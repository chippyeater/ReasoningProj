"""CLI for independent frozen-corpus evaluations. The default plan is offline."""

import argparse
import asyncio
from dataclasses import replace
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import subprocess
from time import monotonic
from unittest.mock import patch
from uuid import uuid4

from app import case_store, llm_client
from app.schemas import InfoUnit, Relation, unique

from .evaluators import (
    ExtractionJudgment, InvestigationJudgment, RelationJudgment, RUBRIC,
    investigation_checks, judge_fingerprint, llm_judge, prf, score_extraction,
    score_investigation, score_relations,
)
from .execution import build_items, canonical_hash, execute, load_frozen_case


EVALS = Path(__file__).resolve().parent
ROOT = EVALS.parent
STAGES = ("extraction", "relation", "investigation")


def dump_models(rows):
    return [row.model_dump(mode="json") for row in rows]


async def evaluate(item, observed, judge_config, judge):
    frozen = item.frozen
    if item.stage == "investigation":
        checks = investigation_checks(item.task)
        steps = observed["steps"]
        ids = {fid for step in steps for fid in step["available_material_ids"]}
        payload = {
            "steps": steps, "checks": checks, "documents": frozen.documents(ids),
            "runtime_file_ids": observed["runtime_file_ids"],
            "info_units": dump_models(u for u in frozen.units if all(r.file_id in ids for r in u.source_refs)),
            "rubric": RUBRIC, "scale": {"0": "failed", "1": "partially met", "2": "fully met"},
        }
        decision, meta = await judge(item.stage, payload, InvestigationJudgment, judge_config)
        return score_investigation(checks, steps, decision), meta

    documents = frozen.documents(observed["runtime_file_ids"])
    payload = {"predictions": observed["predictions"], "documents": documents}
    if item.stage == "extraction":
        predictions = [InfoUnit.model_validate(row) for row in observed["predictions"]]
        payload["gold"] = dump_models(frozen.units)
        if predictions:
            decision, meta = await judge(item.stage, payload, ExtractionJudgment, judge_config)
        else:
            decision, meta = ExtractionJudgment(decisions=[]), None
        return score_extraction(predictions, frozen.units, documents, decision), meta

    predictions = [Relation.model_validate(row) for row in observed["predictions"]]
    payload.update(model_input=observed["model_input"], runtime_file_ids=observed["runtime_file_ids"],
                   gold=dump_models(frozen.relations), negatives=dump_models(frozen.negatives))
    decision, meta = await judge(item.stage, payload, RelationJudgment, judge_config)
    return score_relations(predictions, frozen.relations, frozen.negatives, decision), meta


def write_report(path, report):
    case_store.write_json(path, llm_client.redact(report))


async def run_item(item, directory, config, *, judge=llm_judge):
    record_id = uuid4().hex
    report_path = directory / "items" / f"{record_id}.json"
    runtime = directory / "runtime" / record_id
    report = {
        "key": item.key, "capability": item.stage, "case_id": item.frozen.manifest.case_id,
        "dataset_sha256": item.frozen.fingerprint, "task_id": item.task.task_id if item.task else None,
        "task_type": item.task.metadata.task_type if item.task else None,
        "runtime_path": runtime.relative_to(directory).as_posix(), "report_path": report_path.relative_to(directory).as_posix(),
        "status": "execution_error",
    }
    start = monotonic()

    async def record_judgment(*args):
        decision, meta = await judge(*args)
        report["judge"] = (meta or {}) | {"decision": decision.model_dump(mode="json")}
        return decision, meta

    try:
        report["execution"] = await execute(item, runtime)
        report["execution_elapsed_seconds"] = monotonic() - start
        report["status"] = "scorer_error"
        grade_start = monotonic()
        report["score"], _ = await evaluate(item, report["execution"], config, record_judgment)
        if "judge" in report:
            report["judge"]["elapsed_seconds"] = monotonic() - grade_start
        score = report["score"]
        report["status"] = "needs_review" if score["human_review"] else "scored"
        if report["status"] == "scored" and "metrics" in score and score["metrics"] is None:
            report["status"] = "unscored"
        if report["status"] == "scored" and score.get("passed") is False:
            report["status"] = "agent_failed"
    except Exception as exc:
        report["error"] = {"type": type(exc).__name__, "code": getattr(exc, "code", None), "message": str(exc)}
    report["elapsed_seconds"] = monotonic() - start
    write_report(report_path, report)
    return report


def grading_complete(report):
    return report["status"] in {"scored", "agent_failed"} and "score" in report


def summarize(stage, reports):
    scored = sum(grading_complete(report) for report in reports)
    errors = sum(report["status"] == "execution_error" for report in reports)
    scorer_errors = sum(report["status"] == "scorer_error" for report in reports)
    base = {
        "total_items": len(reports),
        "scored_items": scored,
        "complete": bool(reports) and scored == len(reports),
        "errors": errors + scorer_errors,
        "execution_errors": errors,
        "scorer_errors": scorer_errors,
        "agent_failed": sum(report["status"] == "agent_failed" for report in reports),
        "needs_review": sum(report["status"] == "needs_review" for report in reports),
    }
    if not base["complete"]:
        return base
    if stage == "investigation":
        def rate(group):
            total = len(group)
            passed = sum(bool(r.get("score", {}).get("passed")) for r in group)
            return {"passed": passed, "total": total, "success_rate": passed / total if total else None}

        types = sorted({r["task_type"] for r in reports})
        return base | {"overall": rate(reports), "by_task_type": {
            kind: rate([r for r in reports if r["task_type"] == kind]) for kind in types
        }}

    scores = [r["score"] for r in reports]
    counts = [sum(s["metrics"][k] for s in scores) for k in ("tp", "fp", "fn")]
    result = base | {"micro": prf(*counts)}
    if stage == "extraction":
        exact = sum(s["event_time"]["exact"] for s in scores)
        total = sum(s["event_time"]["total"] for s in scores)
        return result | {"event_time": {"exact": exact, "total": total, "accuracy": exact / total if total else None}}
    hits = sum(len(s["negative_hits"]) for s in scores)
    total = sum(s["negative_total"] for s in scores)
    return result | {"negative_hits": hits, "negative_total": total,
                     "negative_trigger_rate": hits / total if total else None}


def case_directories():
    return sorted(path.parent.parent for path in EVALS.glob("*/fixtures/manifest.json"))


def git_text(*args):
    return subprocess.run(["git", "--no-optional-locks", *args], cwd=ROOT, capture_output=True,
                          check=True, text=True, encoding="utf-8").stdout.strip()


def run_metadata(cases, stages, production_config, judge_config):
    return {
        "created_at": datetime.now(timezone.utc).isoformat(),
        "commit": git_text("rev-parse", "HEAD"),
        "dirty": bool(git_text("status", "--porcelain")),
        "evaluation_code_sha256": canonical_hash(
            {p.name: p.read_text(encoding="utf-8") for p in sorted(EVALS.glob("*.py"))}),
        "production_model": production_config.model,
        "production_provider": production_config.provider,
        "judge_model": judge_config.model,
        "judge_provider": judge_config.provider,
        "judge_prompts": {stage: judge_fingerprint(stage) for stage in stages},
        "cases": {case.manifest.case_id: {"version": case.manifest.gold_version, "sha256": case.fingerprint}
                  for case in cases},
        "production_versions": json.loads((ROOT / "versions.json").read_text(encoding="utf-8")),
    }


async def run_locally(items, directory, config):
    return [await run_item(item, directory, config) for item in items]


def version_timestamp(value):
    try:
        timestamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise argparse.ArgumentTypeError("expected an ISO 8601 timestamp with a timezone") from exc
    if timestamp.tzinfo is None:
        raise argparse.ArgumentTypeError("expected an ISO 8601 timestamp with a timezone")
    return timestamp.astimezone(timezone.utc)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", nargs="?", default="plan", choices=("plan", "sync-datasets", "run"))
    parser.add_argument("--capability", default="all", choices=("all", *STAGES))
    parser.add_argument("--allow-paid-models", action="store_true")
    parser.add_argument("--langfuse", action="store_true", help="publish native Langfuse experiments")
    parser.add_argument("--dataset-version", type=version_timestamp, metavar="TIMESTAMP",
                        help="use the Langfuse snapshot at this ISO 8601 timestamp")
    parser.add_argument("--judge-model", help="judge deployment/model on the configured provider")
    parser.add_argument("--output", type=Path, help="new run directory, defaults to evals/results/<run-id>")
    args = parser.parse_args(argv)
    if args.operation == "run" and not args.allow_paid_models:
        parser.error("run requires --allow-paid-models")
    if args.operation != "run" and args.langfuse:
        parser.error("--langfuse requires run")
    if args.dataset_version is not None and not (args.operation == "run" and args.langfuse):
        parser.error("--dataset-version requires run --langfuse")
    stages = STAGES if args.capability == "all" else (args.capability,)
    cases = [load_frozen_case(path) for path in case_directories()]
    if not cases:
        parser.error("no frozen cases found")
    unique([case.manifest.case_id for case in cases], "case IDs")
    items = {stage: build_items(stage, cases) for stage in stages}
    if args.operation == "plan":
        print(json.dumps({"items": {stage: [item.key for item in group] for stage, group in items.items()}},
                         ensure_ascii=False, indent=2))
        return 0
    if args.operation == "sync-datasets":
        from .langfuse_eval import configured_client, ensure_dataset

        client = configured_client()
        for stage, group in items.items():
            dataset = ensure_dataset(client, stage, group)
            print(json.dumps({"dataset": dataset.name, "dataset_id": dataset.id, "items": len(dataset.items)}))
        return 0
    run_id = uuid4().hex
    directory = (args.output or EVALS / "results" / run_id).resolve()
    production_config = (llm_client.load_investigation_config() if stages == ("investigation",)
                         else llm_client.load_config())
    config = llm_client.load_judge_config()
    if args.judge_model:
        config = replace(config, model=args.judge_model)
    metadata = run_metadata(cases, stages, production_config, config)
    if "investigation" in stages:
        metadata["investigation_model"] = llm_client.load_investigation_config().public_metadata()
    report = {"run_id": run_id, "metadata": metadata, "capabilities": {}}
    directory.mkdir(parents=True, exist_ok=False)
    write_report(directory / "run.json", report)
    try:
        if args.langfuse:
            from .langfuse_eval import configured_client, run_remote
            client = configured_client()
        for stage, group in items.items():
            if args.langfuse:
                results, experiment = run_remote(
                    client, stage, group, directory, config, report, dataset_version=args.dataset_version,
                )
            else:
                with patch.dict(os.environ, {"LOGICWEAVER_OBSERVABILITY_ENABLED": "false"}):
                    results = asyncio.run(run_locally(group, directory, config))
                experiment = None
            report["capabilities"][stage] = {
                "summary": summarize(stage, results),
                "items": [r["report_path"] for r in results],
                "langfuse": experiment,
            }
            write_report(directory / "run.json", report)
    except Exception as exc:
        report["error"] = llm_client.redact({"type": type(exc).__name__, "message": str(exc)})
        write_report(directory / "run.json", report)
        print(json.dumps(report["error"], ensure_ascii=False))
        return 1
    print(directory / "run.json")
    return int(any(not stage["summary"]["complete"] for stage in report["capabilities"].values()))


if __name__ == "__main__":
    raise SystemExit(main())
