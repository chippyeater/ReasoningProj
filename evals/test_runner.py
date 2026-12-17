import json
import os
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

from app import case_store, llm_client

from .evaluators import (
    ExtractionJudgment, InvestigationJudgment, RelationJudgment, RUBRIC,
    investigation_checks, score_extraction, score_investigation, score_relations,
)
from .execution import Item, execute, load_frozen_case
from .runner import run_item, summarize


EVALS = Path(__file__).resolve().parent
CONFIG = llm_client.LLMConfig("azure", "https://offline.invalid/openai/v1", "mock-model", "offline-test")


def model_reply(content):
    return llm_client.LLMReply(json.dumps(content, ensure_ascii=False), {"model": "mock-model", "usage": {"total_tokens": 9}})


def tool(name, args, call_id):
    message = {"role": "assistant", "content": None, "tool_calls": [{
        "id": call_id, "type": "function", "function": {"name": name, "arguments": json.dumps(args)},
    }]}
    return llm_client.ToolReply("", {"model": "mock-model", "usage": {"total_tokens": 5}}, message)


def finish(call_id):
    return tool("finish_investigation", {
        "answer": "尚需核查独立材料。", "answer_basis": "case_material",
        "open_questions": ["材料是否独立？"], "completion_status": "evidence_insufficient",
    }, call_id)


class TestScoring(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.case = load_frozen_case(EVALS / "case_b")

    def test_extraction_counts_duplicate_extra_and_bad_offsets_separately_from_dates(self):
        gold, missed = self.case.units[2:4]
        predicted = gold.model_copy(update={"id": "matched", "event_time": None})
        dupe = predicted.model_copy(update={"id": "dup"})
        extra = predicted.model_copy(update={"id": "extra", "content": "另一条有来源的断言。"})
        invalid = extra.model_copy(update={"id": "invalid", "source_refs": [
            extra.source_refs[0].model_copy(update={"start": extra.source_refs[0].start + 1}),
        ]})
        decisions = [{"prediction_id": uid, "disposition": disposition, "gold_id": gold_id, "reason": "mock"}
                     for uid, disposition, gold_id in [
                         ("matched", "match", gold.id), ("dup", "match", gold.id),
                         ("extra", "valid_extra", None), ("invalid", "valid_extra", None),
                     ]]
        grade = score_extraction([predicted, dupe, extra, invalid], [gold, missed],
                                 self.case.documents([m.file_id for m in self.case.manifest.files]),
                                 ExtractionJudgment(decisions=decisions))
        self.assertEqual([grade["metrics"][k] for k in ("tp", "fp", "fn")], [1, 2, 1])
        self.assertEqual(grade["excluded_extras"], 1)
        self.assertEqual(grade["event_time"]["accuracy"], 0)

    def test_relation_undirected_negative_and_unavailable_gold(self):
        gold = next(r for r in self.case.relations if r.relation_type == "contradict")
        unseen = self.case.relations[-1]
        negative = self.case.negatives[0]
        reversed_edge = gold.model_copy(update={"id": "reverse", "source_id": gold.target_id, "target_id": gold.source_id})
        wrong = gold.model_copy(update={"id": "negative", "source_id": negative.source_id,
                                       "target_id": negative.target_id, "relation_type": negative.relation_type})
        judgment = RelationJudgment(
            decisions=[{"prediction_id": r.id, "verdict": "pass", "reason": "mock"} for r in (reversed_edge, wrong)],
            gold_scope=[{"gold_id": gold.id, "verdict": "pass", "reason": "visible"},
                        {"gold_id": unseen.id, "verdict": "fail", "reason": "not visible"}],
        )
        grade = score_relations([reversed_edge, wrong], [gold, unseen], [negative], judgment)
        self.assertEqual([grade["metrics"][k] for k in ("tp", "fp", "fn")], [1, 1, 1])
        self.assertEqual(grade["gold_total"], 2)
        self.assertEqual(grade["human_review"][0]["gold_id"], unseen.id)
        self.assertEqual(grade["human_review"][0]["kind"], "gold_visibility")
        self.assertEqual(grade["negative_trigger_rate"], 1)
        unseen_grade = score_relations([], [unseen], [], RelationJudgment(
            decisions=[], gold_scope=[{"gold_id": unseen.id, "verdict": "fail", "reason": "not visible"}],
        ))
        self.assertEqual(unseen_grade["metrics"]["fn"], 1)
        self.assertEqual(unseen_grade["missing_gold_ids"], [unseen.id])
        self.assertNotIn("micro", summarize("relation", [{"score": grade, "status": "needs_review"}]))

    def test_investigation_pass_is_independent_of_rubric_and_requires_real_finish(self):
        checks = investigation_checks(self.case.tasks[0])
        judgment = InvestigationJudgment(
            decisions=[{"check_id": c["check_id"], "verdict": "pass", "reason": "mock"} for c in checks],
            **{name: {"score": 0, "reason": "mock"} for name in RUBRIC},
        )
        finish_status = {"finish_status": "validated", "workspace_commit": {"status": "no_change"}}
        passed = score_investigation(checks, [{"action": "query", "outcome": finish_status}], judgment)
        self.assertTrue(passed["passed"])
        finish_status["workspace_commit"]["status"] = "failed"
        failed = score_investigation(checks, [{"action": "query", "outcome": finish_status}], judgment)
        reports = [{"task_type": "qa", "score": passed, "status": "scored"},
                   {"task_type": "multi_turn", "score": failed, "status": "agent_failed"}]
        self.assertEqual(summarize("investigation", reports)["overall"]["success_rate"], 0.5)
        self.assertFalse(failed["passed"])
        incomplete = summarize("investigation", reports + [
            {"status": "scorer_error"}, {"status": "execution_error"}, {"status": "needs_review"},
        ])
        self.assertFalse(incomplete["complete"])
        self.assertNotIn("overall", incomplete)
        self.assertNotIn("by_task_type", incomplete)
        self.assertEqual([incomplete[k] for k in ("agent_failed", "scorer_errors", "execution_errors",
                                                  "needs_review")], [1, 1, 1, 1])


class TestProductionExecution(unittest.IsolatedAsyncioTestCase):
    @classmethod
    def setUpClass(cls):
        cls.case = load_frozen_case(EVALS / "case_b")

    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name)
        for override in (
            patch.dict(os.environ, {"LOGICWEAVER_OBSERVABILITY_ENABLED": "false"}),
            patch.object(llm_client, "load_config", return_value=CONFIG),
            patch.object(llm_client, "_post_completion", side_effect=AssertionError("Network disabled in test")),
        ):
            override.start()
            self.addCleanup(override.stop)

    async def test_scorer_error_preserves_output_and_returned_decisions(self):
        item = Item("extraction", self.case)
        observed = {"predictions": [self.case.units[0].model_dump(mode="json")], "runtime_file_ids": {}}
        judge = AsyncMock(return_value=(ExtractionJudgment(decisions=[]), {"usage": {"total_tokens": 10}}))
        with patch("evals.runner.execute", new=AsyncMock(return_value=observed)):
            report = await run_item(item, self.path, CONFIG, judge=judge)
        self.assertEqual(report["status"], "scorer_error")
        self.assertEqual(report["execution"], observed)
        self.assertEqual(report["judge"]["decision"], {"decisions": []})
        self.assertEqual(report["judge"]["usage"]["total_tokens"], 10)
        self.assertNotIn("score", report)

    async def test_extraction_uses_production_parse_and_normalizes_runtime_source_ids(self):
        def respond(config, prompt, model_input, schema):
            self.assertEqual(model_input["existing_issue_set"], [])
            self.assertEqual(len(model_input["files"]), len(self.case.manifest.files))
            quote = model_input["files"][0]["quote_units"][0]
            return model_reply({"core_issue": None, "issue_set": [], "info_units": [{
                "local_id": "person", "type": "entity", "subtype": "person", "title": "时某",
                "content": "案件材料的陈述人。", "evidence_ids": [quote["quote_id"]],
                "speaker": None, "side": None, "actor_local_id": None, "target_local_id": None, "related_issue": None,
            }]})

        async def judge(stage, payload, schema, config):
            self.assertEqual(stage, "extraction")
            prediction = payload["predictions"][0]
            self.assertEqual(prediction["source_refs"][0]["file_id"], "B01")
            self.assertEqual(len(payload["gold"]), len(self.case.units))
            return schema(decisions=[{"prediction_id": prediction["id"], "disposition": "valid_extra",
                                      "gold_id": None, "reason": "mock"}]), {"requested_model": config.model}

        with patch.object(llm_client, "call_structured", side_effect=respond) as mock:
            report = await run_item(Item("extraction", self.case), self.path, CONFIG, judge=judge)
        self.assertEqual(mock.await_count, 1)
        self.assertEqual(report["status"], "scored", report.get("error"))
        self.assertEqual(report["score"]["excluded_extras"], 1)
        self.assertEqual(report["execution"]["diagnostics"]["total_tokens"], 9)
        self.assertTrue((self.path / report["report_path"]).is_file())

    async def test_relation_model_gets_only_production_gold_input_without_full_documents(self):
        def respond(config, prompt, model_input, schema):
            self.assertEqual(set(model_input), {"core_issue", "issue_set", "info_units", "scope", "existing_relations"})
            self.assertEqual(model_input["existing_relations"], [])
            self.assertEqual({u["id"] for u in model_input["info_units"]}, {u.id for u in self.case.units})
            self.assertTrue(all(r["file_id"].startswith("file-")
                                for u in model_input["info_units"] for r in u["source_refs"]))
            return model_reply({"relations": [self.case.relations[0].model_dump(mode="json")]})

        with patch.object(llm_client, "call_structured", side_effect=respond) as mock:
            result = await execute(Item("relation", self.case), self.path / "relation")
        self.assertEqual(mock.await_count, 1)
        self.assertEqual(result["predictions"][0]["source_id"], self.case.relations[0].source_id)
        self.assertEqual(result["model_input"]["existing_relations"], [])

    async def test_multiturn_has_isolated_material_batches_and_carries_persisted_proposals(self):
        task = next(t for t in self.case.tasks if any(step.action == "add_materials" for step in t.steps))
        initial_store = case_store.DATA_DIR
        observed_ids = []

        def respond(config, messages, definitions, **kwargs):
            case = case_store.load_current_case()
            observed_ids.append({u.id for u in case.info_units})
            match len(observed_ids):
                case 1:
                    return tool("search_info_units", {"query": "承认 盗窃", "limit": 8, "types": ["position"]}, "search")
                case 2:
                    return tool("propose_hypothesis", {"content": "供述的事实基础尚需核对。",
                                "rationale": "核实首次供述的独立依据。", "info_unit_ids": ["BU07"]}, "proposal")
                case 3:
                    return finish("turn-1")
                case 4:
                    return tool("search_info_units", {"query": "定位 骑行", "limit": 8, "types": ["event"]}, "supplement")
                case 5:
                    return finish("turn-2")
            raise AssertionError("Unexpected extra model call")

        with patch.object(llm_client, "call_tools", side_effect=respond):
            result = await execute(Item("investigation", self.case, task), self.path / "task")
        first, add, second = result["steps"]
        self.assertEqual(len(observed_ids), 5)
        self.assertTrue(all("BU14" not in ids for ids in observed_ids[:3]))
        self.assertIn("BU14", observed_ids[3])
        self.assertTrue(first["effective_proposals"])
        self.assertTrue(first["after_workspace"]["hypotheses"])
        self.assertEqual(second["outcome"]["finish_status"], "validated")
        self.assertEqual(first["after_workspace"], add["before_workspace"])
        self.assertEqual(first["after_workspace"], second["before_workspace"])
        self.assertEqual(case_store.DATA_DIR, initial_store)


class TestLangfuseExperiment(unittest.TestCase):
    def test_native_sdk_experiment_and_scores_without_network(self):
        from datetime import datetime, timezone
        from uuid import uuid4

        import httpx
        from langfuse import Langfuse
        from langfuse.api import Dataset, DatasetItem
        from opentelemetry.sdk.trace import TracerProvider
        from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter

        from .langfuse_eval import DATASET_NAMES, dataset_definition, run_remote

        case = load_frozen_case(EVALS / "case_b")
        item = Item("relation", case)
        other = Item("relation", load_frozen_case(EVALS / "case_a"))
        name = DATASET_NAMES["relation"]
        entries = dataset_definition("relation", [item])
        stamp = datetime.now(timezone.utc)
        dataset = Dataset(id="dataset", name=name, metadata={"capability": "relation"}, project_id="project",
                          created_at=stamp, updated_at=stamp)
        rows = [DatasetItem(id=item_id, **entry, dataset_id=dataset.id, dataset_name=name,
                            created_at=stamp, updated_at=stamp, media_references=[])
                for item_id, entry in entries.items()]
        exporter = InMemorySpanExporter()
        requests = []

        def transport(request):
            requests.append(request.url.path)
            if request.url.path.endswith("/projects"):
                return httpx.Response(200, json={"data": [{"id": "project", "name": "offline",
                                      "organization": {"id": "org", "name": "offline"}, "metadata": {}}]})
            if request.method == "GET" and request.url.path.endswith("/datasets/" + name):
                return httpx.Response(200, json=dataset.model_dump(mode="json", by_alias=True))
            if request.method == "GET" and request.url.path.endswith("/dataset-items"):
                wire_version = request.url.params["version"]
                self.assertEqual(datetime.fromisoformat(wire_version), stamp)
                return httpx.Response(200, json={
                    "data": [row.model_dump(mode="json", by_alias=True) for row in rows],
                    "meta": {"page": 1, "limit": 50, "totalItems": 1, "totalPages": 1},
                })
            if request.method == "POST" and request.url.path.endswith("/scores"):
                return httpx.Response(202, json={"message": "Accepted"})
            raise AssertionError(f"Unexpected offline SDK request: {request.url.path}")

        with httpx.Client(transport=httpx.MockTransport(transport)) as http:
            client = Langfuse(public_key="pk-offline-" + uuid4().hex, secret_key="offline",
                              base_url="https://offline.invalid", tracer_provider=TracerProvider(),
                              span_exporter=exporter, httpx_client=http, environment="test")
            try:
                score = {"metrics": {"tp": 1, "fp": 0, "fn": 0, "precision": 1.0, "recall": 1.0, "f1": 1.0},
                         "negative_trigger_rate": 0.0, "negative_hits": [], "negative_total": 10}
                row = {"key": item.key, "task_type": None, "score": score, "status": "scored", "report_path": "item.json"}
                report = {"run_id": uuid4().hex, "metadata": {
                    "commit": "test", "dirty": False, "evaluation_code_sha256": "test",
                    "production_model": "mock", "judge_model": "mock",
                    "judge_prompts": {"relation": "test"},
                }}
                with patch("evals.runner.run_item", new=AsyncMock(return_value=row)) as execute_item:
                    results, experiment = run_remote(
                        client, "relation", [other, item], Path("."), CONFIG, report, dataset_version=stamp,
                    )
                    execute_item.assert_awaited_once_with(item, Path("."), CONFIG)
                with patch("evals.runner.run_item", new=AsyncMock()) as execute_item:
                    with self.assertRaisesRegex(ValueError, "matching frozen checkout"):
                        run_remote(client, "relation", [other], Path("."), CONFIG, report, dataset_version=stamp)
                    execute_item.assert_not_awaited()
                self.assertEqual(results, [row])
                self.assertEqual(experiment["dataset_version"], stamp.isoformat())
                self.assertIn(item.key, experiment["trace_ids"])
                versions = [span.attributes["langfuse.experiment.item.version"] for span in exporter.get_finished_spans()
                            if "langfuse.experiment.item.version" in span.attributes]
                self.assertEqual({datetime.fromisoformat(value) for value in versions}, {stamp})
                self.assertTrue(any(path.endswith("/scores") for path in requests))
            finally:
                client.shutdown()

    def test_sync_upserts_using_stable_ids_and_skips_identical_items(self):
        from langfuse.api.core.api_error import ApiError

        from .langfuse_eval import DATASET_NAMES, ensure_dataset

        item = Item("extraction", load_frozen_case(EVALS / "case_b"))
        changed = Item("extraction", replace(item.frozen, fingerprint="new"))
        name = DATASET_NAMES["extraction"]
        datasets = {}
        rows = {}
        writes = []

        def get_dataset(name):
            if name not in datasets:
                raise ApiError(status_code=404)
            return SimpleNamespace(metadata=datasets[name], items=list(rows.values()))

        def create_dataset(*, name, metadata, **_):
            datasets[name] = metadata

        def create_dataset_item(*, dataset_name, id, **definition):
            self.assertEqual(dataset_name, name)
            writes.append(id)
            rows[id] = SimpleNamespace(id=id, **definition)

        client = SimpleNamespace(get_dataset=get_dataset, create_dataset=create_dataset,
                                 create_dataset_item=create_dataset_item)
        ensure_dataset(client, "extraction", [item])
        ensure_dataset(client, "extraction", [item])
        self.assertEqual(len(writes), 1)
        ensure_dataset(client, "extraction", [changed])
        self.assertEqual(writes, [writes[0], writes[0]])
        self.assertEqual(list(datasets), [name])
        self.assertEqual(rows[writes[0]].input["case_sha256"], "new")

        rows["unmanaged"] = SimpleNamespace(id="unmanaged", input={}, expected_output={}, metadata={}, status="ACTIVE")
        with self.assertRaisesRegex(ValueError, "Unexpected items"):
            ensure_dataset(client, "extraction", [item])
        self.assertEqual(len(writes), 2)
