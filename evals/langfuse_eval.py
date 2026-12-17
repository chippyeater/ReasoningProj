"""Versioned Langfuse Datasets and native Experiments for the evaluation CLI."""

from importlib.metadata import version
from uuid import NAMESPACE_URL, uuid5

from langfuse import Evaluation
from langfuse.api.core.api_error import ApiError

from app import observability

from .evaluators import investigation_checks


DATASET_NAMES = {
    "extraction": "LogicWeaver InfoUnit Extraction",
    "relation": "LogicWeaver Relation Extraction",
    "investigation": "LogicWeaver Investigation Agent",
}


def configured_client():
    backend = observability._get_backend(observability.load_settings())
    if backend is None:
        raise ValueError("Enable the existing Langfuse configuration to publish evaluations")
    return backend.client


def dataset_definition(stage, items):
    definitions = {}
    for item in items:
        case = item.frozen
        data = {"item_key": item.key, "case_id": case.manifest.case_id, "case_sha256": case.fingerprint,
                "material_ids": [m.file_id for m in case.manifest.files]}
        labels = {"gold_version": case.manifest.gold_version}
        if stage == "extraction":
            expected = {"info_units": [unit.model_dump(mode="json") for unit in case.units]}
        elif stage == "relation":
            expected = {"relations": [edge.model_dump(mode="json") for edge in case.relations],
                        "negative_relations": [edge.model_dump(mode="json") for edge in case.negatives]}
        else:
            task = item.task
            data["initial_state"] = task.initial_state.model_dump(mode="json")
            data["material_ids"] = task.initial_state.material_ids
            data["steps"] = [
                step.model_dump(mode="json", exclude={"success_criteria", "critical_errors"}) for step in task.steps
            ]
            labels["task_type"] = task.metadata.task_type
            expected = {"checks": investigation_checks(task)}
        item_id = str(uuid5(NAMESPACE_URL, f"urn:logicweaver:eval:{stage}:{item.key}"))
        definitions[item_id] = {"input": data, "expected_output": expected, "metadata": labels, "status": "ACTIVE"}
    return definitions


def remote_items(dataset):
    return {item.id: {field: getattr(item, field) for field in ("input", "expected_output", "metadata", "status")}
            for item in dataset.items}


def ensure_dataset(client, stage, items):
    name = DATASET_NAMES[stage]
    metadata = {"capability": stage}
    expected = dataset_definition(stage, items)
    try:
        dataset = client.get_dataset(name)
    except ApiError as exc:
        if exc.status_code != 404:
            raise
        client.create_dataset(name=name, description=f"Frozen LogicWeaver {stage} evaluation", metadata=metadata)
        dataset = client.get_dataset(name)
    if dataset.metadata != metadata:
        raise ValueError(f"Langfuse dataset metadata differs: {name}")
    actual = remote_items(dataset)
    if actual.keys() - expected.keys():
        raise ValueError(f"Unexpected items in Langfuse dataset: {name}")
    if actual != expected:
        for item_id, definition in expected.items():
            if actual.get(item_id) != definition:
                client.create_dataset_item(dataset_name=name, id=item_id, **definition)
        dataset = client.get_dataset(name)
        if remote_items(dataset) != expected:
            raise ValueError(f"Langfuse dataset differs after synchronization: {name}")
    return dataset


def numeric_scores(stage, scores, scope=None):
    prefix = f"logicweaver.{stage}." + (f"{scope}." if scope else "")
    return [Evaluation(name=prefix + name, value=value) for name, value in scores.items() if value is not None]


def item_scores(stage, report):
    from .runner import grading_complete

    if not grading_complete(report):
        return []
    grade = report["score"]
    if stage == "investigation":
        return numeric_scores(stage, {"task_pass": int(grade["passed"])} | {
            key: entry["score"] for key, entry in grade["rubric"].items()
        })
    result = {key: value for key, value in (grade["metrics"] or {}).items() if key in {"precision", "recall", "f1"}}
    if stage == "extraction":
        result["event_time_accuracy"] = grade["event_time"]["accuracy"]
    else:
        result["negative_trigger_rate"] = grade["negative_trigger_rate"]
    return numeric_scores(stage, result)


def run_remote(client, stage, items, directory, config, run_report, *, dataset_version=None):
    from .runner import run_item, summarize

    if dataset_version is None:
        dataset = ensure_dataset(client, stage, items)
    else:
        name = DATASET_NAMES[stage]
        dataset = client.get_dataset(name, version=dataset_version)
        expected = dataset_definition(stage, items)
        if not dataset.items or any(expected.get(item_id) != entry or entry["status"] != "ACTIVE"
                                    for item_id, entry in remote_items(dataset).items()):
            raise ValueError(f"Historical Langfuse dataset {name} at {dataset_version.isoformat()} does not match "
                             "the local frozen inputs. Use the matching frozen checkout.")
        keys = {item.input["item_key"] for item in dataset.items}
        items = [item for item in items if item.key in keys]
    lookup = {item.key: item for item in items}
    reports = {}

    async def task(*, item, **_):
        logical = lookup[item.input["item_key"]]
        report = await run_item(logical, directory, config)
        reports[logical.key] = report
        return {key: report[key] for key in ("key", "task_type", "status", "score", "report_path", "error")
                if key in report}

    def evaluator(*, output, **_):
        return item_scores(stage, output) if isinstance(output, dict) else []

    def aggregate(*, item_results, **_):
        if len(item_results) != len(items) or any(not isinstance(row.output, dict) for row in item_results):
            return []
        summary = summarize(stage, [row.output for row in item_results])
        if not summary["complete"]:
            return []
        if stage == "investigation":
            return numeric_scores(stage, {"success_rate": summary["overall"]["success_rate"]} | {
                f"{kind}.success_rate": item["success_rate"] for kind, item in summary["by_task_type"].items()
            }, "aggregate")
        metrics = {key: value for key, value in (summary["micro"] or {}).items()
                   if key in {"precision", "recall", "f1"}}
        if stage == "extraction":
            metrics["event_time_accuracy"] = summary["event_time"]["accuracy"]
        else:
            metrics["negative_trigger_rate"] = summary["negative_trigger_rate"]
        return numeric_scores(stage, metrics, "micro")

    try:
        experiment = dataset.run_experiment(
            name=f"LogicWeaver {stage}", run_name=f"{stage}-{run_report['run_id']}", task=task,
            evaluators=[evaluator], run_evaluators=[aggregate], max_concurrency=1,
            metadata={key: run_report["metadata"][key] for key in (
                "commit", "dirty", "evaluation_code_sha256", "production_model", "judge_model", "judge_prompts",
            )} | {"langfuse_sdk": version("langfuse"), "run_id": run_report["run_id"]},
        )
    finally:
        client.flush()
    traces = {row.item.input["item_key"]: row.trace_id for row in experiment.item_results if row.trace_id}
    if (reports.keys() != lookup.keys() or traces.keys() != lookup.keys()
            or len(experiment.item_results) != len(items)):
        raise ValueError("Native experiment returned incomplete item or trace results. Inspect local item reports.")
    return [reports[item.key] for item in items], {
        "status": "submitted", "dataset": dataset.name, "dataset_id": dataset.id,
        "dataset_version": dataset.version.isoformat() if dataset.version is not None else None,
        "experiment_id": experiment.experiment_id, "experiment_url": experiment.experiment_url,
        "trace_ids": traces,
    }
