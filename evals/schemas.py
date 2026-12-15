"""Shared fixture and task contracts for the three LogicWeaver evaluations."""

from typing import Annotated, Literal

from pydantic import Field, field_validator

from app.reasoning_models import ReasoningState
from app.schemas import ContractModel, FileType, Index, RelationType, SourceKind, Text


Sha256 = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]
MaterialIds = Annotated[list[Text], Field(min_length=1)]


class Material(ContractModel):
    file_id: Text
    filename: Text
    file_type: FileType
    source_kind: SourceKind
    raw_path: Text
    text_path: Text
    raw_sha256: Sha256
    text_sha256: Sha256
    chars: Index


class Manifest(ContractModel):
    case_id: Text
    case_title: Text
    gold_version: Text
    origin: Text
    source_url: Text | None = None
    files: Annotated[list[Material], Field(min_length=1)]


class Issues(ContractModel):
    core_issue: Text | None
    issue_set: list[Text]
    review_status: Text | None = None


class NegativeRelation(ContractModel):
    id: Text
    source_id: Text
    target_id: Text
    relation_type: RelationType
    reason: Text


class Criterion(ContractModel):
    description: Text
    info_unit_ids: list[Text] = Field(default_factory=list)
    material_ids: list[Text] = Field(default_factory=list)


class InitialState(ContractModel):
    material_ids: MaterialIds
    current_issue: Text
    selected_info_unit_ids: list[Text] = Field(default_factory=list)
    workspace: ReasoningState = Field(default_factory=ReasoningState)

    @field_validator("workspace")
    @classmethod
    def check_seed_state(cls, workspace: ReasoningState) -> ReasoningState:
        if workspace.investigation_runs or workspace.accepted_proposals:
            raise ValueError("workspace seeds contain reasoning objects only")
        return workspace


class Step(ContractModel):
    success_criteria: list[Criterion] = Field(default_factory=list)
    critical_errors: list[Text] = Field(default_factory=list)


class QueryStep(Step):
    action: Literal["query"]
    query: Text


class AddMaterialsStep(Step):
    action: Literal["add_materials"]
    material_ids: MaterialIds


TaskStep = Annotated[QueryStep | AddMaterialsStep, Field(discriminator="action")]


class TaskMetadata(ContractModel):
    task_type: Text
    scenario_tags: list[Text] = Field(default_factory=list)
    title: Text | None = None
    historical_trace_id: Text | None = None
    historical_observation_id: Text | None = None
    review_notes: list[Text] = Field(default_factory=list)


class Task(ContractModel):
    task_id: Text
    initial_state: InitialState
    steps: Annotated[list[TaskStep], Field(min_length=1)]
    success_criteria: Annotated[list[Criterion], Field(min_length=1)]
    critical_errors: list[Text]
    metadata: TaskMetadata
