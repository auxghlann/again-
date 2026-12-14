from typing import Any, Dict, List, Optional
from pydantic import AliasChoices, BaseModel, ConfigDict, Field

from backend.schemas.execute import SqlDialect, SqlRow


class ProjectSourceTable(BaseModel):
    """Preview representation of a raw source table seeded by setup_sql."""
    name: str
    description: Optional[str] = None
    columns: List[str] = Field(default_factory=list)
    rows: List[SqlRow] = Field(default_factory=list)


class ProjectSummary(BaseModel):
    """Catalog summary card item for a Real-World Project."""
    id: str
    title: str
    subtitle: str
    domain: str
    difficulty: str
    language: str
    tags: List[str] = Field(default_factory=list)
    order_index: int = 0
    total_steps: int = 0
    solved: bool = False
    submission_count: int = 0


class ProjectStepExpectedOutput(BaseModel):
    """Expected table columns and deterministic rows for a pipeline step."""
    columns: List[str] = Field(default_factory=list)
    rows: List[SqlRow] = Field(default_factory=list)


class ProjectStepItem(BaseModel):
    """Public step specification for the multi-step pipeline workbench."""
    id: str
    project_id: str
    step_order: int
    model_name: str
    layer: str
    depends_on: List[str] = Field(default_factory=list)
    title: str
    description_md: str
    starter_code: str
    validation_order_by: Optional[str] = None
    expected_output: ProjectStepExpectedOutput


class ProjectDetailResponse(BaseModel):
    """Full project metadata, raw source previews, and ordered pipeline steps."""
    id: str
    title: str
    subtitle: str
    domain: str
    difficulty: str
    language: str
    tags: List[str] = Field(default_factory=list)
    overview_md: str
    source_tables: List[ProjectSourceTable] = Field(default_factory=list)
    order_index: int = 0
    solved: bool = False
    steps: List[ProjectStepItem] = Field(default_factory=list)


class ProjectSubmissionItem(BaseModel):
    """Recorded full-pipeline submission history item."""
    id: str
    project_id: str
    language: str
    status: str
    passed_steps: int
    total_steps: int
    runtime_ms: int
    submitted_steps: Dict[str, str] = Field(default_factory=dict)
    created_at: str


class PipelineRunRequest(BaseModel):
    """Request payload to execute a multi-step SQL pipeline."""
    model_config = ConfigDict(populate_by_name=True)

    project_id: str = Field(validation_alias=AliasChoices("project_id", "projectId"))
    steps: Dict[str, str] = Field(default_factory=dict)
    up_to_step_order: Optional[int] = Field(
        default=None,
        ge=1,
        validation_alias=AliasChoices("up_to_step_order", "upToStepOrder"),
    )
    is_submission: bool = Field(
        default=False,
        validation_alias=AliasChoices("is_submission", "isSubmission"),
    )
    dialect: SqlDialect = Field(default="postgresql")
    connection_string: Optional[str] = Field(
        default=None,
        validation_alias=AliasChoices("connection_string", "connectionString"),
    )


class PipelineStepRunResult(BaseModel):
    """Per-step execution and grading result."""
    step_id: str
    step_order: int
    model_name: str
    layer: str
    title: str
    passed: bool
    status: str
    runtime_ms: int
    columns: Optional[List[str]] = None
    rows: Optional[List[SqlRow]] = None
    expected_rows: Optional[List[SqlRow]] = None
    diff: Optional[str] = None
    error: Optional[str] = None


class PipelineRunResponse(BaseModel):
    """Structured result from an atomic multi-step pipeline execution."""
    passed: bool
    status: str
    passed_steps: int
    total_steps: int
    executed_steps: int
    runtime_ms: int
    dialect: str
    steps: List[PipelineStepRunResult] = Field(default_factory=list)
    error: Optional[str] = None
    submission_id: Optional[str] = None
