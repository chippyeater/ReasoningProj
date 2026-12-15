"""Validate populated case directories without writing or contacting a model."""

import argparse
import hashlib
import json
from pathlib import Path
import sys

from pydantic import TypeAdapter

from app.file_parsers import parse_text
from app.schemas import (ExtractionOutput, InfoUnit, InfoUnitType, Relation, RelationType,
                         check_relations, unique)
from app.validation import event_time_supported

from .schemas import AddMaterialsStep, Criterion, Issues, Manifest, NegativeRelation, Task


def fixture_path(case_dir: Path, value: str, kind: str) -> Path:
    base = (case_dir / "fixtures" / kind).resolve()
    path = case_dir / value
    if (not value.startswith(f"fixtures/{kind}/") or ".." in Path(value).parts
            or not path.resolve().is_relative_to(base)):
        raise ValueError(f"fixture path must stay in fixtures/{kind}: {value}")
    return path


def read_texts(case_dir: Path, manifest: Manifest) -> dict[str, str]:
    unique([item.file_id for item in manifest.files], "manifest.files.file_id")
    unique([item.raw_path for item in manifest.files], "manifest.files.raw_path")
    unique([item.text_path for item in manifest.files], "manifest.files.text_path")
    texts = {}
    for item in manifest.files:
        raw_path = fixture_path(case_dir, item.raw_path, "raw")
        raw = raw_path.read_bytes()
        text = fixture_path(case_dir, item.text_path, "parsed").read_text(encoding="utf-8")
        if raw_path.name != item.filename or hashlib.sha256(raw).hexdigest() != item.raw_sha256:
            raise ValueError(f"{item.file_id}: raw filename or SHA-256 mismatch")
        if len(text) != item.chars or hashlib.sha256(text.encode("utf-8")).hexdigest() != item.text_sha256:
            raise ValueError(f"{item.file_id}: parsed text length or SHA-256 mismatch")
        if parse_text(item.file_type, raw) != text:
            raise ValueError(f"{item.file_id}: production parser and fixed text differ")
        texts[item.file_id] = text
    return texts


def check_units(units: list[InfoUnit], manifest: Manifest, texts: dict[str, str]) -> None:
    kinds = {item.file_id: item.source_kind for item in manifest.files}
    for unit in units:
        if unit.type == InfoUnitType.event and unit.subtype not in {"reported", "documented"}:
            raise ValueError(f"{unit.id}: event subtype must be reported or documented")
        if not event_time_supported(unit.event_time, unit.source_refs):
            raise ValueError(f"{unit.id}: event_time lacks explicit support in the cited text")
        for ref in unit.source_refs:
            if ref.file_id not in texts or ref.source_kind != kinds[ref.file_id]:
                raise ValueError(f"{unit.id}: unknown source or source_kind mismatch for {ref.file_id}")
            if texts[ref.file_id][ref.start:ref.end] != ref.quote:
                raise ValueError(f"{unit.id}: source quote differs from fixed text at {ref.file_id}:{ref.start}")


def edge_key(relation: Relation | NegativeRelation) -> tuple[str, str, RelationType]:
    source, target = relation.source_id, relation.target_id
    if relation.relation_type == RelationType.contradict and target < source:
        source, target = target, source
    return source, target, relation.relation_type


def check_edges(units: list[InfoUnit], positive: list[Relation], negative: list[NegativeRelation]) -> None:
    check_relations(units, positive)
    unique([r.id for r in [*positive, *negative]], "relation IDs")
    positive_keys = {edge_key(r) for r in positive}
    negative_keys = {edge_key(r) for r in negative}
    if len(positive_keys) != len(positive) or len(negative_keys) != len(negative):
        raise ValueError("duplicate relation or equivalent reverse contradiction")
    if positive_keys & negative_keys:
        raise ValueError("the same relation cannot be both positive and negative")
    unit_ids = {unit.id for unit in units}
    for r in negative:
        if r.source_id == r.target_id or not {r.source_id, r.target_id} <= unit_ids:
            raise ValueError(f"{r.id}: invalid negative relation endpoints")


def require_ids(ids: list[str], available: set[str], label: str) -> None:
    unique(ids, label)
    if missing := set(ids) - available:
        raise ValueError(f"{label}: unknown or unavailable IDs {sorted(missing)}")


def check_criteria(criteria: list[Criterion], available: set[str], visible_units: set[str]) -> None:
    for criterion in criteria:
        require_ids(criterion.material_ids, available, "criterion.material_ids")
        require_ids(criterion.info_unit_ids, visible_units, "criterion.info_unit_ids")


def check_task(task: Task, extraction: ExtractionOutput, material_ids: set[str]) -> None:
    sources = {unit.id: {ref.file_id for ref in unit.source_refs} for unit in extraction.info_units}
    state = task.initial_state
    if state.current_issue not in extraction.issue_set:
        raise ValueError("initial_state.current_issue is absent from issue_set")
    require_ids(state.material_ids, material_ids, "initial_state.material_ids")
    available = set(state.material_ids)
    visible = {uid for uid, file_ids in sources.items() if file_ids <= available}
    require_ids(state.selected_info_unit_ids, visible, "initial_state.selected_info_unit_ids")
    for gap in state.workspace.gaps:
        require_ids(gap.basis_info_unit_ids, visible, f"{gap.id}.basis_info_unit_ids")
        require_ids(gap.addressing_info_unit_ids, visible, f"{gap.id}.addressing_info_unit_ids")
    for link in state.workspace.links:
        require_ids([link.info_unit_id], visible, f"{link.id}.info_unit_id")

    has_query = False
    for index, step in enumerate(task.steps, start=1):
        try:
            if isinstance(step, AddMaterialsStep):
                require_ids(step.material_ids, material_ids - available, "add_materials.material_ids")
                available.update(step.material_ids)
            else:
                has_query = True
            visible = {uid for uid, file_ids in sources.items() if file_ids <= available}
            check_criteria(step.success_criteria, available, visible)
        except ValueError as exc:
            raise ValueError(f"step {index}: {exc}") from exc
    if not has_query:
        raise ValueError("task must contain a query")
    check_criteria(task.success_criteria, available, visible)


def json_lines(path: Path) -> list:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def validate_case(case_dir: Path) -> tuple[Manifest, list[Task], dict[str, int]]:
    manifest = Manifest.model_validate_json((case_dir / "fixtures/manifest.json").read_bytes())
    gold = case_dir / "gold"
    issues = Issues.model_validate_json((gold / "issues.json").read_bytes())
    extraction = ExtractionOutput(core_issue=issues.core_issue, issue_set=issues.issue_set,
                                  info_units=json_lines(gold / "info_units.jsonl"))
    units = extraction.info_units
    check_units(units, manifest, read_texts(case_dir, manifest))
    relations = TypeAdapter(list[Relation]).validate_python(json_lines(gold / "relations.jsonl"))
    negatives = TypeAdapter(list[NegativeRelation]).validate_python(json_lines(gold / "negative_relations.jsonl"))
    check_edges(units, relations, negatives)
    tasks = TypeAdapter(list[Task]).validate_json((case_dir / "tasks.json").read_bytes())
    unique([task.task_id for task in tasks], "task IDs")
    material_ids = {item.file_id for item in manifest.files}
    for task in tasks:
        try:
            check_task(task, extraction, material_ids)
        except ValueError as exc:
            raise ValueError(f"{task.task_id}: {exc}") from exc
    return manifest, tasks, {"materials": len(manifest.files), "info_units": len(units),
                             "relations": len(relations), "negative_relations": len(negatives),
                             "tasks": len(tasks)}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cases", nargs="*", type=Path, help="case directories; defaults to all with a fixture manifest")
    args = parser.parse_args()
    cases = args.cases or sorted(path.parent.parent for path in Path(__file__).parent.glob("*/fixtures/manifest.json"))
    if not cases:
        parser.error("no case manifests found")
    case_ids, task_ids = [], []
    try:
        for case_dir in cases:
            manifest, tasks, counts = validate_case(case_dir)
            case_ids.append(manifest.case_id)
            task_ids.extend(task.task_id for task in tasks)
            print(f"{case_dir.name}: " + ", ".join(f"{key}={count}" for key, count in counts.items()))
        unique(case_ids, "case IDs")
        unique(task_ids, "task IDs across cases")
    except (OSError, ValueError) as exc:
        print(f"{case_dir}: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
