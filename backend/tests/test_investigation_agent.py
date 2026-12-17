"""Case A offline loop tests; actual model transport and tracing are mocked."""
import asyncio
from copy import deepcopy
import json
import os
import unittest
from unittest.mock import patch

import test_investigation_tools as fixtures
from app import investigation_agent as agent, investigation_tools as tools, llm_client, observability
from app.errors import AppError

CONFIG = llm_client.LLMConfig("azure", "https://test.openai.azure.com/openai/v1", "mock-model", "test-secret")


def tool(name, args, call_id="call-1"):
    message = {"role": "assistant", "content": None, "tool_calls": [{
        "id": call_id, "type": "function", "function": {
            "name": name, "arguments": json.dumps(args, ensure_ascii=False) if not isinstance(args, str) else args}}]}
    return llm_client.ToolReply("", {"choices": [{"finish_reason": "tool_calls", "message": message}],
                                     "model": "mock-model", "usage": {"total_tokens": 25}}, message)


def final(text):
    message = {"role": "assistant", "content": text}
    return llm_client.ToolReply(text, {"model": "mock-model", "choices": [{"finish_reason": "stop", "message": message}]}, message)


def batch(*replies):
    reply = replies[0]
    message = {**reply.message, "tool_calls": [call for part in replies for call in part.message["tool_calls"]]}
    return llm_client.ToolReply(reply.content, {**reply.response,
        "choices": [{"finish_reason": "tool_calls", "message": message}]}, message)


def finish(goal, *, status="evidence_insufficient", statement=None,
           questions=(), call_id="finish", answer=None, basis="case_material"):
    text = statement or "材料中存在相关陈述，其真实性仍需核实。"
    return tool("finish_investigation", {"answer": answer or text,
        "answer_basis": "general" if status == "unsupported" else basis,
        "open_questions": list(questions) or ([] if status == "completed" else ["仍缺独立材料核实。"]),
        "completion_status": status}, call_id)


class TestInvestigationAgent(unittest.TestCase):
    def setUp(self):
        self.fixture = fixtures.TestInvestigationTools()
        self.fixture.setUp()
        self.addCleanup(self.fixture.doCleanups)
        self.case, self.data_dir = self.fixture.case, self.fixture.data_dir
        for override in (patch.dict(os.environ, {"LOGICWEAVER_OBSERVABILITY_ENABLED": "false"}),
                         patch.object(llm_client, "load_config", return_value=CONFIG)):
            override.start()
            self.addCleanup(override.stop)

    def tearDown(self):
        self.assertEqual(self.case.model_dump_json(), self.fixture.before_case)
        current = self.fixture.disk_snapshot()
        for name, raw in self.fixture.before_files.items():
            self.assertEqual(current[name], raw)
        allowed = {"issue_workspaces.json", "issue_workspaces.lock"} if getattr(self, "_workspace_enabled", False) else set()
        self.assertTrue(all("/runs/" in name.replace(chr(92), "/") or name.replace(chr(92), "/").split("/")[-1] in allowed
                            for name in current.keys() - self.fixture.before_files.keys()))

    def run_script(self, goal, replies, selected=None, case=None, **kwargs):
        self._workspace_enabled = getattr(self, "_workspace_enabled", False) or kwargs.get("issue_key") is not None
        calls = []
        async def respond(config, messages, definitions, schema=None, *, tool_choice="auto"):
            calls.append({"messages": deepcopy(messages), "tool_choice": tool_choice, "definitions": definitions, "schema": schema})
            if not callable(replies) and len(calls) > len(replies):
                last_result = json.loads(messages[-1]["content"]).get("previous_tool_result") or {}
                self.fail("Unexpected model continuation: " + json.dumps(last_result, ensure_ascii=False))
            reply = replies(calls[-1], len(calls)) if callable(replies) else replies[len(calls) - 1]
            if isinstance(reply, Exception):
                raise reply
            return reply
        with patch.object(llm_client, "call_tools", side_effect=respond):
            result = asyncio.run(agent.run_investigation(case or self.case, goal, selected, **kwargs))
        if not callable(replies):
            self.assertEqual(len(calls), len(replies))
        return result, calls

    def audits(self):
        return [json.loads(path.read_text(encoding="utf-8")) for path in (self.data_dir / self.case.case_id / "runs").glob("*.output.json")]

    def test_fact_query_reads_without_plan_and_finishes_in_three_calls(self):
        answer = "据张某陈述，新租客3月8日入住，尚未独立核实。"
        result, calls = self.run_script("什么时候入住", [tool("search_info_units", {"query": "入住"}),
            tool("get_evidence", {"info_unit_id": "U026"}, "source"),
            finish('什么时候入住', statement=answer, status='completed')])
        self.assertEqual(result["answer"], answer)
        self.assertEqual(result["model_call_count"], 3)
        self.assertEqual(result["completion_status"], "completed")
        self.assertEqual(result["proposals"], [])
        self.assertNotIn("question_state", result)
        self.assertNotIn("phase", result)
        first = json.loads(calls[0]["messages"][1]["content"])
        self.assertNotIn("case_info_directory", first)
        self.assertNotIn("core_issue", first)
        self.assertEqual(first["materials"]["info_units"]["items"], [])
        for call in calls:
            self.assertEqual(len(call["messages"]), 2)
            self.assertEqual(len(call["definitions"]), 6)
            self.assertEqual(call["tool_choice"], "auto")
            schema = json.dumps(call["definitions"])
            for field in ("question_ids", "step_id", "update_questions", "update_investigation_steps"):
                self.assertNotIn(field, schema)
            state = json.loads(call["messages"][1]["content"])
            self.assertFalse({"activities", "phase", "remaining_budget", "question_state", "tool_policy"} & state.keys())

    def test_selected_summary_requires_an_actual_read_before_using_sources(self):
        result, calls = self.run_script("核对陈述", [tool("get_evidence", {"info_unit_id": "U029"}),
            finish('核对陈述', status='completed')], selected=["U029"])
        state = json.loads(calls[0]["messages"][1]["content"])
        self.assertEqual(state["materials"]["info_units"]["items"][0]["id"], "U029")
        self.assertEqual(state["materials"]["source_refs"]["items"], [])
        self.assertNotIn("obtained_source_ref_indices", state["materials"]["info_units"]["items"][0])
        self.assertEqual(result["tool_budget_used"]["read"], 1)

    def test_capabilities_and_metadata_complete_without_artifacts_or_reads(self):
        for goal, answer, basis in (("你能做什么", "我可以检索案件、核对来源并提出待确认建议。", "general"),
                                   ("有多少信息节点", "当前案件有17个InfoUnit。", "case_metadata")):
            with self.subTest(goal=goal):
                result, calls = self.run_script(goal, [finish(goal, status="completed", answer=answer, basis=basis)])
                self.assertEqual(result["answer"], answer)
                self.assertNotIn("findings", result)
                self.assertEqual(result["proposals"], [])
                self.assertEqual(len(calls), 1)

    def test_directory_cannot_establish_case_facts_or_citations(self):
        result, calls = self.run_script("核对损失", [finish("核对损失", call_id="premature"),
            tool("get_evidence", {"info_unit_id": "U029"}, "read"),
            finish('核对损失', status='completed')])
        self.assertEqual(json.loads(calls[1]["messages"][1]["content"])["previous_tool_result"]["recovery"]["code"], "initial_information_required")
        self.assertEqual(result["completion_status"], "completed")

    def test_read_batch_returns_both_results_before_next_reasoning_turn(self):
        result, calls = self.run_script("核对", [batch(
            tool("get_evidence", {"info_unit_id": "U026"}, "first"),
            tool("get_evidence", {"info_unit_id": "U029"}, "second")),
            finish("核对")])
        state = json.loads(calls[1]["messages"][1]["content"])
        results = state["previous_tool_result"]["results"]
        self.assertEqual([row["tool_call_id"] for row in results], ["first", "second"])
        self.assertEqual([row["effect_status"] for row in results], ["read", "read"])
        self.assertEqual({row["info_unit_id"] for row in state["materials"]["source_refs"]["items"]}, {"U026", "U029"})
        self.assertEqual(result["model_call_count"], 2)
        self.assertEqual(result["tool_budget_used"]["read"], 2)
        self.assertEqual([row["model_step"] for row in self.audits()[0]["tool_calls"]], [1, 1, 2])

    def test_invalid_batches_run_no_tools_and_return_actionable_recovery(self):
        def read(call_id="read"):
            return tool("get_evidence", {"info_unit_id": "U026"}, call_id)

        bad_args = tool("search_info_units", {"bad_key": True}, "bad")
        result, calls = self.run_script("核对", [
            batch(read(), finish("核对")),
            batch(read(), tool("propose_hypothesis", {}, "proposal")),
            batch(read(), read()),
            batch(read(), bad_args),
            read(), finish("核对"),
        ])
        for turn, reason in enumerate(("finish_investigation", "propose_hypothesis", "唯一 ID", "参数无效"), 1):
            recover = json.loads(calls[turn]["messages"][1]["content"])["previous_tool_result"]["recovery"]
            self.assertEqual(recover["code"], "invalid_tool_batch")
            self.assertIn("均未执行", recover["recovery_hint"])
            self.assertIn(reason, recover["recovery_hint"])
        self.assertEqual(result["tool_attempt_count"], 2)
        self.assertEqual([row["model_step"] for row in self.audits()[0]["tool_calls"]], [5, 6])

    def test_no_progress_closure_returns_explicit_failure_for_remaining_batch_members(self):
        reads = [tool("search_info_units", {"query": f"不存在的凭证{i}"}, str(i)) for i in range(4)]
        result, calls = self.run_script("核对", [batch(*reads), finish("核对")])
        previous = json.loads(calls[1]["messages"][1]["content"])["previous_tool_result"]
        self.assertEqual([row["execution_status"] for row in previous["results"]], ["succeeded"] * 3 + ["failed"])
        self.assertEqual(previous["results"][-1]["recovery"]["code"], "no_progress_limit")
        self.assertEqual(previous["recovery"]["constraints"]["allowed_tools"], ["finish_investigation"])
        self.assertEqual(result["tool_budget_used"]["read"], 3)
        self.assertEqual(result["tool_attempt_count"], 4)

    def test_work_memory_retains_earlier_material_without_duplicate_messages(self):
        result, calls = self.run_script("比较双方陈述", [tool("get_relations", {"info_unit_ids": ["U029"], "relation_types": ["contradict"]}),
            tool("get_evidence", {"info_unit_id": "U029"}, "sources-a"),
            tool("get_evidence", {"info_unit_id": "U036"}, "sources-b"),
            tool("search_info_units", {"query": "月租"}, "rent"),
            finish('比较双方陈述', status='completed')])
        materials = json.loads(calls[-1]["messages"][1]["content"])["materials"]
        obtained = {r["id"] for r in materials["info_units"]["items"]} | {r["info_unit_id"] for r in materials["source_refs"]["items"]}
        self.assertTrue({"U029", "U036", "U004"} <= obtained)
        self.assertTrue({"U029", "U036"} <= {r["info_unit_id"] for r in materials["source_refs"]["items"]})
        self.assertEqual(result["relevant_relation_ids"], ["R010"])
        self.assertTrue(all(len(c["messages"]) == 2 for c in calls))

    def test_empty_and_truncated_reads_keep_distinct_scopes(self):
        result, calls = self.run_script("查找凭证", [tool("search_info_units", {"query": "押金", "limit": 1}),
            tool("search_info_units", {"query": "不存在的凭证"}, "empty"), finish("查找凭证")])
        state = json.loads(calls[-1]["messages"][1]["content"])
        self.assertEqual([n["status"] for n in state["previous_tool_result"]["notices"]], ["empty"])
        self.assertTrue(state["materials"]["info_units"]["items"])
        self.assertEqual(result["completion_status"], "evidence_insufficient")

    def test_invalid_reference_is_rejected_then_exact_source_can_recover(self):
        from test_reasoning_proposals import suggestion, proposal_call
        invalid = suggestion("hypothesis")
        invalid["info_unit_ids"] = ["U026"]
        invalid["info_unit_ids"] = ["foreign-unit"]
        valid = {**invalid, "info_unit_ids": ["U026"]}
        _, calls = self.run_script("核对", [tool("search_info_units", {"query": "入住"}),
            proposal_call(invalid, [], "invalid"),
            tool("get_evidence", {"info_unit_id": "U026"}, "source"),
            proposal_call(valid, [], "valid"), finish("核对", status="completed")], issue_key=self.case.issue_set[1])
        recovery = json.loads(calls[2]["messages"][1]["content"])["previous_tool_result"]["recovery"]
        self.assertEqual(recovery["code"], "invalid_investigation_reference")
        self.assertEqual(recovery["tool"], "propose_hypothesis")
        self.assertEqual(recovery["arguments"]["info_unit_ids"], ["foreign-unit"])

    def test_malformed_arguments_and_removed_parameters_never_dispatch(self):
        result, calls = self.run_script("核对", [tool("search_info_units", {"query": "入住", "step_id": "S1"}),
            tool("get_evidence", '{"info_unit_ids":["U029"],"info_unit_ids":["U036"]}', "duplicate-key"),
            tool("get_evidence", {"info_unit_id": "U029"}, "read"),
            finish('核对', status='completed')])
        self.assertTrue(all(c["result"]["status"] == "invalid_request" for c in self.audits()[0]["tool_calls"][:2]))
        self.assertEqual(result["completion_status"], "completed")

    def test_real_tool_failure_can_end_with_specific_limitation(self):
        with patch.object(tools, "get_evidence", side_effect=OSError("unavailable")):
            result, calls = self.run_script("核对来源", [tool("get_evidence", {"info_unit_id": "U029"}),
                finish("核对来源", questions=["来源文件读取失败，尚不能核对陈述。"] )])
        self.assertEqual(json.loads(calls[-1]["messages"][1]["content"])["previous_tool_result"]["recovery"]["code"], "investigation_tool_failed")
        self.assertEqual(result["completion_status"], "evidence_insufficient")
        self.assertEqual(result["evidence_refs"], [])

    def test_unknown_id_failure_cannot_substitute_for_actual_read(self):
        _, calls = self.run_script("核对", [tool("get_evidence", {"info_unit_id": "foreign"}),
            finish("核对", call_id="too-soon"), tool("search_info_units", {"query": "月租"}, "read"), finish("核对")])
        self.assertEqual(json.loads(calls[2]["messages"][1]["content"])["previous_tool_result"]["recovery"]["code"], "initial_information_required")

    def test_empty_read_can_finish_with_an_explicit_limitation(self):
        result, _ = self.run_script("查凭证", [tool("search_info_units", {"query": "没有这种凭证"}),
            finish("查凭证", questions=["未找到匹配节点，不能据此确认凭证不存在。"])])
        self.assertEqual(result["completion_status"], "evidence_insufficient")
        self.assertEqual(result["stop_reason"], "finish_investigation")

    def test_budget_exhaustion_leaves_only_finish_available(self):
        case = self.case.model_copy(deep=True)
        case.info_units = [case.info_units[0].model_copy(update={"id": f"budget-{i}",
            "title": f"budgetfixture{i}", "content": "独立信息", "source_refs": []}) for i in range(8)]
        case.relations = []
        reads = [tool("search_info_units", {"query": f"budgetfixture{i}"}, str(i)) for i in range(8)]
        extra = tool("search_info_units", {"query": "其他"}, "extra")
        result, calls = self.run_script("核对", [batch(*reads[:7]), batch(reads[7], extra),
            reads[7], finish("核对", status="budget_exhausted")], case=case)
        self.assertEqual(result["completion_status"], "budget_exhausted")
        self.assertEqual(result["tool_budget_used"]["read"], 8)
        self.assertEqual(result["tool_attempt_count"], 9)
        recovery = json.loads(calls[2]["messages"][1]["content"])["previous_tool_result"]["recovery"]
        self.assertIn("剩余调查工具预算为 1 次", recovery["recovery_hint"])
        self.assertEqual({d["function"]["name"] for d in calls[-1]["definitions"]}, {
            "finish_investigation"})

    def test_repeated_read_keeps_finish_available(self):
        result, _ = self.run_script("核对", [tool("get_evidence", {"info_unit_id": "U029"}, str(i)) for i in range(4)] + [finish("核对")])
        self.assertEqual(result["stop_reason"], "finish_investigation")
        self.assertEqual(result["summary_status"], "completed")
        self.assertIsNotNone(result["answer"])
        self.assertEqual(sum(t["executed"] for t in self.audits()[0]["tool_calls"]), 2)

    def test_search_excludes_selected_and_cached_visible_nodes(self):
        _, calls = self.run_script("查月租", [tool("search_info_units", {"query": "月租"}, str(i)) for i in range(3)]
            + [finish("查月租")], selected=["U029"])
        reads = self.audits()[0]["tool_calls"][:3]
        self.assertEqual([r["id"] for r in reads[0]["result"]["items"]], ["U004"])
        self.assertEqual(reads[0]["excluded_info_unit_ids"], ["U029"])
        self.assertEqual(reads[1]["excluded_info_unit_ids"], ["U004", "U029"])
        self.assertEqual(reads[1]["result"]["status"], "empty")
        self.assertFalse(reads[1]["result"].get("cached"))
        self.assertTrue(reads[2]["result"]["cached"])
        self.assertEqual(reads[2]["result"]["items"], [])
        for call in calls:
            search = next(d for d in call["definitions"] if d["function"]["name"] == "search_info_units")
            self.assertEqual(set(search["function"]["parameters"]["properties"]), {"query", "types", "limit"})

    def test_search_excludes_a_matching_initial_node(self):
        _, calls = self.run_script("查月租", [tool("search_info_units", {"query": "月租"}), finish("查月租")], selected=["U004"])
        self.assertEqual(self.audits()[0]["tool_calls"][0]["result"]["status"], "empty")
        material = json.loads(calls[1]["messages"][1]["content"])["materials"]["info_units"]["items"]
        self.assertEqual([r["id"] for r in material], ["U004"])

    def test_different_empty_searches_close_reads_but_allow_finish(self):
        result, _ = self.run_script("查凭证", [tool("search_info_units", {"query": f"不存在的凭证{i}"}, str(i)) for i in range(3)] + [finish("查凭证")])
        self.assertEqual(result["stop_reason"], "finish_investigation")
        self.assertEqual(result["tool_budget_used"]["read"], 3)
        self.assertEqual([t["no_progress"] for t in self.audits()[0]["tool_calls"]], [1, 2, 3, 3])

    def test_successful_duplicate_material_does_not_reset_no_progress(self):
        response = tools.search_info_units(self.case, "月租")
        # Even a successful tool response cannot turn existing IDs/reordering into progress.
        with patch.object(tools, "search_info_units", return_value=response):
            result, _ = self.run_script("查月租", [tool("search_info_units", {"query": f"不同查询{i}"}, str(i)) for i in range(4)] + [finish("查月租")])
        self.assertEqual(result["stop_reason"], "finish_investigation")
        reads = self.audits()[0]["tool_calls"][:-1]
        self.assertTrue(all(r["result"]["status"] == "ok" for r in reads))
        self.assertEqual([r["read_progress"] for r in reads], [True, False, False, False])

    def test_new_material_resets_empty_search_no_progress(self):
        self.run_script("查月租", [
            tool("search_info_units", {"query": "不存在凭证甲"}, "empty-a"),
            tool("search_info_units", {"query": "不存在凭证乙"}, "empty-b"),
            tool("search_info_units", {"query": "月租"}, "new"),
            tool("search_info_units", {"query": "不存在凭证丙"}, "empty-c"),
            tool("search_info_units", {"query": "不存在凭证丁"}, "empty-d"), finish("查月租")])
        self.assertEqual([t["no_progress"] for t in self.audits()[0]["tool_calls"]], [1, 2, 0, 1, 2, 2])

    def test_new_relation_and_source_each_reset_no_progress(self):
        self.run_script("比较依据", [
            tool("search_info_units", {"query": "不存在凭证甲"}, "empty-a"),
            tool("search_info_units", {"query": "不存在凭证乙"}, "empty-b"),
            tool("get_relations", {"info_unit_ids": ["U029"], "relation_types": ["contradict"]}, "relation"),
            tool("search_info_units", {"query": "不存在凭证丙"}, "empty-c"),
            tool("search_info_units", {"query": "不存在凭证丁"}, "empty-d"),
            tool("get_evidence", {"info_unit_id": "U029"}, "source"), finish("比较依据")])
        reads = self.audits()[0]["tool_calls"]
        self.assertEqual([r["no_progress"] for r in reads], [1, 2, 0, 1, 2, 0, 0])
        self.assertTrue(reads[2]["read_progress"])
        self.assertTrue(reads[5]["read_progress"])

    def large_material_case(self):
        case = self.case.model_copy(deep=True)
        seed = case.info_units[0]
        case.info_units = [seed.model_copy(update={"id": f"large-{i}", "title": label + "长"*3400,
            "content": "节点内容", "source_refs": []}) for i, label in enumerate(("首个条件", "第二条件"))]
        case.relations = []
        context = {"current_issue": self.case.issue_set[1], "canvas": {
            "info_units": [tools._summary(u) for u in case.info_units], "relations": []}}
        return case, context

    def test_omitted_seen_node_and_cached_search_restore_visible_material(self):
        case, context = self.large_material_case()
        result, calls = self.run_script("比较条件", [tool("search_info_units", {"query": "第二条件"}),
            tool("search_info_units", {"query": "首个条件"}, "restore-first"),
            tool("search_info_units", {"query": "第二条件"}, "restore-cached"), finish("比较条件")],
            case=case, work_context=context)
        views = [json.loads(c["messages"][1]["content"])["materials"]["info_units"] for c in calls]
        self.assertEqual([[r["id"] for r in v["items"]] for v in views],
            [["large-0"], ["large-1"], ["large-0"], ["large-1"]])
        self.assertTrue(all("omitted_ids" not in v and "context_truncated" not in v for v in views))
        reads = self.audits()[0]["tool_calls"][:3]
        self.assertTrue(reads[-1]["result"]["cached"])
        self.assertEqual([r["no_progress"] for r in reads], [0, 0, 0])
        self.assertEqual(result["stop_reason"], "finish_investigation")

    def test_empty_read_cannot_gain_progress_by_reordering_existing_memory(self):
        case, context = self.large_material_case()
        result, calls = self.run_script("比较条件", [tool("get_evidence", {"info_unit_id": f"large-{i}"}, str(n))
            for n, i in enumerate((1, 0, 1))] + [finish("比较条件")], case=case, work_context=context)
        views = [json.loads(c["messages"][1]["content"])["materials"]["info_units"] for c in calls]
        self.assertNotEqual(views[0]["items"], views[1]["items"])
        self.assertEqual(result["stop_reason"], "finish_investigation")
        self.assertEqual([t["no_progress"] for t in self.audits()[0]["tool_calls"]], [1, 2, 3, 3])

    def test_plain_prose_requires_delivery_but_does_not_become_accepted_answer(self):
        result, calls = self.run_script("介绍能力", [final("尚未提交的回答"), finish("介绍能力", status="completed", basis="general", answer="可检索并核对案件材料。")])
        self.assertEqual(calls[1]["tool_choice"], "required")
        self.assertEqual(result["answer"], "可检索并核对案件材料。")

    def test_empty_case_has_no_forced_retrieval(self):
        case = self.case.model_copy(deep=True); case.info_units = []; case.relations = []
        result, _ = self.run_script("调查事实", [finish("调查事实")], case=case)
        self.assertEqual(result["completion_status"], "evidence_insufficient")
        self.assertEqual(result["tool_budget_used"]["read"], 0)

    def test_model_failure_has_no_retry_and_keeps_audit(self):
        with self.assertRaises(llm_client.LLMFailure):
            self.run_script("调查", [llm_client.LLMFailure("llm_timeout", "mock timeout")])
        self.assertEqual(len(self.audits()[0]["model_calls"]), 1)

    def test_unwritable_audit_prevents_model_call(self):
        with patch.object(agent, "write_json", side_effect=OSError("read-only")), patch.object(llm_client, "call_tools") as model:
            with self.assertRaises(AppError):
                asyncio.run(agent.run_investigation(self.case, "调查"))
            model.assert_not_called()

    def test_invalid_initial_inputs_never_call_model(self):
        for goal, ids in (("", None), (" "*10, None), ("字"*2001, None), ("调查", ["foreign"]), ("调查", ["U029", "U029"])):
            with patch.object(llm_client, "call_tools") as model, self.assertRaises(AppError):
                asyncio.run(agent.run_investigation(self.case, goal, ids))
            model.assert_not_called()

    def test_retrieved_fact_can_be_answered_without_proposals(self):
        result, _ = self.run_script("合同记载多少月租", [tool("search_info_units", {"query": "月租"}),
            finish("合同记载多少月租", status="completed", answer="节点摘要记载月租3000元，原始合同尚未核对。")])
        self.assertNotIn("findings", result)
        self.assertEqual(result["proposals"], [])
        self.assertEqual(result["completion_status"], "completed")

    def test_selected_source_is_not_implicitly_read_and_explicit_failure_grants_no_source(self):
        case = self.case.model_copy(deep=True)
        next(u for u in case.info_units if u.id == "U029").source_refs[0].quote += "错误转写"
        result, calls = self.run_script("核对陈述", [tool("get_evidence", {"info_unit_id": "U029"}),
            finish("核对陈述", status="evidence_insufficient", questions=["初始来源未通过核验，尚不能核对原句。"] )], selected=["U029"], case=case)
        state = json.loads(calls[0]["messages"][1]["content"])
        self.assertEqual(state["materials"]["source_refs"]["items"], [])
        self.assertNotIn("notices", state)
        state = json.loads(calls[1]["messages"][1]["content"])
        self.assertEqual(state["previous_tool_result"]["recovery"]["code"], "source_quote_mismatch")
        self.assertNotIn("notices", state)
        self.assertEqual(state["materials"]["source_refs"]["items"], [])
        self.assertEqual(result["evidence_refs"], [])

    def test_relation_basis_ids_do_not_grant_unretrieved_unit_permission(self):
        from test_reasoning_proposals import suggestion, proposal_call
        case = self.case.model_copy(deep=True)
        next(r for r in case.relations if r.id == "R010").evidence_unit_ids.append("U010")
        proposal = {**suggestion("hypothesis"), "info_unit_ids": ["U010"]}
        _, calls = self.run_script("比较依据", [tool("get_relations", {"info_unit_ids": ["U029"], "relation_types": ["contradict"]}),
            proposal_call(proposal, [], "bad"),
            finish('比较依据', status='completed')], case=case, issue_key=case.issue_set[1])
        self.assertEqual(json.loads(calls[2]["messages"][1]["content"])["previous_tool_result"]["recovery"]["code"], "invalid_investigation_reference")
