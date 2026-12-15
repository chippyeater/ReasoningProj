"""Run frozen inputs through the application services in an isolated CaseStore."""

from contextlib import contextmanager
from dataclasses import dataclass
import hashlib
import io
import json
from pathlib import Path
from time import monotonic

from starlette.datastructures import UploadFile

from app import case_store
from app.case_service import append_files_to_case, create_empty_case
from app.extraction_service import run_extraction
from app.investigation_agent import run_investigation
from app.issue_workspaces import get_issue_workspaces, persist_issue_workspaces
from app.relation_service import run_relation
from app.schemas import CaseData, InfoUnit, ParseStatus, Relation

from .schemas import AddMaterialsStep, Issues, Manifest, NegativeRelation, Task
from .validate import json_lines, validate_case


def canonical_hash(data):
    return hashlib.sha256(json.dumps(
        data, ensure_ascii=False, sort_keys=True, separators=(",", ":"),
    ).encode("utf-8")).hexdigest()


@dataclass(frozen=True)
class FrozenCase:
    path: Path
    manifest: Manifest
    tasks: list[Task]
    issues: Issues
    units: list[InfoUnit]
    relations: list[Relation]
    negatives: list[NegativeRelation]
    fingerprint: str

    def documents(self, ids):
        return {
            m.file_id: {"filename": m.filename, "source_kind": m.source_kind.value,
                        "text": (self.path / m.text_path).read_text(encoding="utf-8")}
            for m in self.manifest.files if m.file_id in ids
        }


def load_frozen_case(path):
    path = Path(path)
    manifest, tasks, _ = validate_case(path)
    gold = path / "gold"
    issues = Issues.model_validate_json((gold / "issues.json").read_bytes())
    units = [InfoUnit.model_validate(row) for row in json_lines(gold / "info_units.jsonl")]
    relations = [Relation.model_validate(row) for row in json_lines(gold / "relations.jsonl")]
    negatives = [NegativeRelation.model_validate(row) for row in json_lines(gold / "negative_relations.jsonl")]
    files = [path / "fixtures/manifest.json", path / "tasks.json", *sorted(gold.glob("*.json*"))]
    fingerprint = canonical_hash({p.relative_to(path).as_posix(): p.read_text(encoding="utf-8") for p in files})
    return FrozenCase(path, manifest, tasks, issues, units, relations, negatives, fingerprint)


@dataclass(frozen=True)
class Item:
    stage: str
    frozen: FrozenCase
    task: Task | None = None

    @property
    def key(self):
        case_id = self.frozen.manifest.case_id
        return f"{case_id}/{self.task.task_id}" if self.task else case_id


def build_items(stage, cases):
    if stage == "investigation":
        return [Item(stage, case, task) for case in cases for task in case.tasks]
    return [Item(stage, case) for case in cases]


@contextmanager
def isolated_store(path):
    """Production CaseStore is process-global. Only serial CLI execution is supported."""
    path.mkdir(parents=True, exist_ok=False)
    previous = case_store.DATA_DIR
    case_store.DATA_DIR = path
    try:
        yield
    finally:
        case_store.DATA_DIR = previous


async def upload_batch(frozen, case, material_ids, file_ids):
    lookup = {m.file_id: m for m in frozen.manifest.files}
    batch = [lookup[material_id] for material_id in material_ids]
    uploads = [UploadFile(io.BytesIO((frozen.path / m.raw_path).read_bytes()), filename=m.filename) for m in batch]
    try:
        next_case = await append_files_to_case(case, uploads, {m.filename: m.source_kind for m in batch})
    finally:
        for upload in uploads:
            await upload.close()
    added = next_case.files[len(case.files):]
    for fixture, file in zip(batch, added, strict=True):
        if file.parse_status != ParseStatus.parsed:
            raise ValueError(f"Production could not parse {fixture.file_id}")
        text = case_store.read_parsed_document(next_case.case_id, file).text
        if hashlib.sha256(text.encode("utf-8")).hexdigest() != fixture.text_sha256:
            raise ValueError(f"Production parsed text differs from frozen material {fixture.file_id}")
        file_ids[fixture.file_id] = file.file_id
    return next_case


def remap_refs(unit, file_ids):
    return unit.model_copy(update={"source_refs": [
        ref.model_copy(update={"file_id": file_ids[ref.file_id]}) for ref in unit.source_refs
    ]})


def expose_gold(frozen, case, file_ids, *, relations):
    units = [remap_refs(u, file_ids) for u in frozen.units if all(ref.file_id in file_ids for ref in u.source_refs)]
    visible = {u.id for u in units}
    edges = [r for r in frozen.relations if {r.source_id, r.target_id, *r.evidence_unit_ids} <= visible]
    payload = case.model_dump(mode="json") | {
        "core_issue": frozen.issues.core_issue, "issue_set": frozen.issues.issue_set,
        "info_units": units, "relations": edges if relations else [],
    }
    case = CaseData.model_validate(payload)
    case_store.save_case(case, set_current=False)
    return case


def read_audit(case, relative_path):
    path = case_store.artifact_path(case.case_id, relative_path)
    return json.loads(path.read_text(encoding="utf-8"))


def stage_audit(case):
    saved = case_store.load_case_snapshot(case.case_id)
    return read_audit(case, saved.stage_runs[-1].output_snapshot_path)


def call_diagnostics(audit):
    calls = audit.get("model_calls", [])
    responses = [call["raw_response"] for call in calls if "raw_response" in call]
    if not responses:
        responses = [response for response in (
            audit.get("raw_response"), (audit.get("repair") or {}).get("raw_response"),
        ) if response is not None]
    usage = [response.get("usage") if isinstance(response, dict) else None for response in responses]
    tokens = [entry.get("total_tokens") if isinstance(entry, dict) else None for entry in usage]
    tools = audit.get("tool_calls", [])
    return {
        "model_calls": len(calls), "tool_calls": len(tools),
        "tool_errors": sum(not call.get("executed") or
                           (call.get("result") or {}).get("status") in {"error", "invalid_request"}
                           or bool((call.get("result") or {}).get("error")) for call in tools),
        "total_tokens": sum(tokens) if len(tokens) == len(calls) and all(type(t) is int for t in tokens) else None,
        "model_records": [{k: v for k, v in call.items() if k not in {"request", "raw_response", "message"}}
                          for call in calls],
        "response_models": [r.get("model") if isinstance(r, dict) else None for r in responses],
        "discarded_count": audit.get("discarded_count", 0),
    }


def reasoning_snapshot(case, issue):
    state = get_issue_workspaces(case).workspaces[issue].reasoning
    return state, state.model_dump(mode="json", exclude={"investigation_runs", "accepted_proposals"})


async def run_task(item, case, file_ids):
    task = item.task
    state = task.initial_state
    issue = state.current_issue
    case = await upload_batch(item.frozen, case, state.material_ids, file_ids)
    case = expose_gold(item.frozen, case, file_ids, relations=True)
    workspaces = get_issue_workspaces(case)
    workspaces.active_issue = issue
    workspaces.workspaces[issue].reasoning = state.workspace.model_copy(deep=True)
    persist_issue_workspaces(case, workspaces)
    observations = []
    for index, step in enumerate(task.steps, 1):
        _, before = reasoning_snapshot(case, issue)
        if isinstance(step, AddMaterialsStep):
            case = await upload_batch(item.frozen, case, step.material_ids, file_ids)
            case = expose_gold(item.frozen, case, file_ids, relations=True)
            observation = {"added_material_ids": step.material_ids}
        else:
            started = monotonic()
            result = await run_investigation(case, step.query, state.selected_info_unit_ids, issue_key=issue)
            audit = read_audit(case, f"runs/{result['run_id']}.output.json")
            persisted, _ = reasoning_snapshot(case, issue)
            applied = persisted.investigation_runs.get(result["run_id"])
            observation = {
                "query": step.query, "outcome": result,
                "effective_proposals": [p.model_dump(mode="json") for p in applied.proposals]
                if applied is not None and applied.status == "applied" else [],
                "diagnostics": call_diagnostics(audit) | {"elapsed_seconds": monotonic() - started},
            }
        _, after = reasoning_snapshot(case, issue)
        observations.append(observation | {
            "step": index, "action": step.action, "available_material_ids": list(file_ids),
            "available_info_unit_ids": [u.id for u in case.info_units], "available_relation_ids": [r.id for r in case.relations],
            "before_workspace": before, "after_workspace": after, "workspace_changed": before != after,
        })
    return {"steps": observations, "runtime_file_ids": file_ids}


async def execute(item, path):
    with isolated_store(path):
        case = create_empty_case(item.frozen.manifest.case_title)
        file_ids = {}
        if item.stage == "investigation":
            return await run_task(item, case, file_ids)
        material_ids = [m.file_id for m in item.frozen.manifest.files]
        case = await upload_batch(item.frozen, case, material_ids, file_ids)
        if item.stage == "relation":
            case = expose_gold(item.frozen, case, file_ids, relations=False)
            result = await run_relation(case)
            saved = case_store.load_case_snapshot(case.case_id)
            audit = read_audit(case, saved.stage_runs[-1].input_snapshot_path)
            return {
                "predictions": [r.model_dump(mode="json") for r in result.added_relations],
                "runtime_file_ids": file_ids, "model_input": audit.get("model_input"),
                "diagnostics": call_diagnostics(stage_audit(case)),
            }
        if item.stage != "extraction":
            raise ValueError(f"Unknown evaluation capability: {item.stage}")
        result = await run_extraction(case)
        if result is None:
            raise ValueError("Production extraction unexpectedly skipped the item")
        reverse = {runtime: frozen for frozen, runtime in file_ids.items()}
        return {
            "predictions": [remap_refs(u, reverse).model_dump(mode="json") for u in result.info_units],
            "runtime_file_ids": file_ids, "diagnostics": call_diagnostics(stage_audit(case)),
        }
