from pathlib import Path
import json
import unittest

from app.schemas import ExtractionOutput

from evals.schemas import Criterion, Task
from evals.validate import check_task, json_lines, validate_case


EVALS = Path(__file__).parent


class TestEvaluationData(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cases = {name: validate_case(EVALS / name) for name in ("case_a", "case_b", "case_c")}

    def test_frozen_cases_pass_the_same_validation(self):
        for name, expected in {
            "case_a": (11, 28, 7, 4, 4, 5),
            "case_b": (6, 17, 7, 10, 4, 5),
            "case_c": (7, 17, 2, 7, 5, 5),
        }.items():
            with self.subTest(case=name):
                _, tasks, counts = self.cases[name]
                queries = sum(step.action == "query" for task in tasks for step in task.steps)
                self.assertEqual(
                    tuple(counts[key] for key in ("materials", "info_units", "relations", "negative_relations", "tasks"))
                    + (queries,), expected,
                )

    def test_multiturn_tasks_exclude_supplements_and_their_gold_until_they_are_added(self):
        for name, task_id, supplements, initial_counts in (
            ("case_a", "AI04", {f"A{i:02d}" for i in range(6, 12)}, (5, 17, 3, 2)),
            ("case_b", "BI04", {"B05", "B06"}, (4, 12, 3, 5)),
        ):
            with self.subTest(case=name):
                case = EVALS / name
                manifest, tasks, _ = self.cases[name]
                material_ids = {material.file_id for material in manifest.files}
                task = next(task for task in tasks if task.task_id == task_id).model_copy(deep=True)
                initial = set(task.initial_state.material_ids)
                self.assertEqual(initial, material_ids - supplements)
                self.assertEqual([step.action for step in task.steps], ["query", "add_materials", "query"])
                self.assertEqual(set(task.steps[1].material_ids), supplements)
                self.assertTrue(all(set(t.initial_state.material_ids) == initial for t in tasks))
                issues = json.loads((case / "gold/issues.json").read_text(encoding="utf-8"))
                extraction = ExtractionOutput(core_issue=issues["core_issue"], issue_set=issues["issue_set"],
                                              info_units=json_lines(case / "gold/info_units.jsonl"))
                available_units = {u.id for u in extraction.info_units if {ref.file_id for ref in u.source_refs} <= initial}
                positives = json_lines(case / "gold/relations.jsonl")
                negatives = json_lines(case / "gold/negative_relations.jsonl")
                self.assertEqual((len(initial), len(available_units),
                                  sum({r["source_id"], r["target_id"], *r["evidence_unit_ids"]} <= available_units
                                      for r in positives),
                                  sum({r["source_id"], r["target_id"]} <= available_units for r in negatives)),
                                 initial_counts)
                future = sorted({u.id for u in extraction.info_units} - available_units)
                task.steps[0].success_criteria.append(Criterion(description="未来补证", info_unit_ids=future))
                with self.assertRaisesRegex(ValueError, rf"step 1:.*{future[0]}"):
                    check_task(task, extraction, material_ids)

    def test_agent_visible_filenames_and_text_contain_no_fixture_labels(self):
        for name, (manifest, _, _) in self.cases.items():
            for material in manifest.files:
                with self.subTest(case=name, file_id=material.file_id):
                    text = (EVALS / name / material.text_path).read_text(encoding="utf-8")
                    self.assertNotRegex(material.filename + "\n" + text, r"模拟|无关对照材料|(?i:TEST-)")

    def test_query_and_material_steps_reject_fields_from_the_other_operation(self):
        task = self.cases["case_a"][1][0].model_dump(mode="json")
        task["steps"][0]["material_ids"] = task["initial_state"]["material_ids"]
        with self.assertRaisesRegex(ValueError, "extra_forbidden"):
            Task.model_validate(task)
