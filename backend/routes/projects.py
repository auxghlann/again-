from typing import Any, Dict, List, Optional
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from backend.db.database import get_db_session
from backend.db.queries.projects import (
    delete_project_submission,
    get_project_detail,
    list_project_submissions,
    list_projects,
    record_project_submission,
)
from backend.runner.pipeline import PipelineStepSpec, run_sql_pipeline
from backend.runner.sql_engine import get_sql_engine
from backend.schemas.execute import SqlRow
from backend.schemas.projects import (
    PipelineRunRequest,
    PipelineRunResponse,
    PipelineStepRunResult,
    ProjectDetailResponse,
    ProjectSubmissionItem,
    ProjectSummary,
)

router = APIRouter(tags=["projects"])


@router.get("/projects", response_model=List[ProjectSummary])
def get_projects_catalog(
    db: Session = Depends(get_db_session),
) -> Any:
    """Returns all real-world data engineering projects with completion status."""
    return list_projects(db)


@router.get("/projects/{project_id}", response_model=ProjectDetailResponse)
def get_project(
    project_id: str,
    db: Session = Depends(get_db_session),
) -> Any:
    """Returns full project details, raw source previews, and ordered pipeline steps."""
    project = get_project_detail(db, project_id)
    if not project:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Project '{project_id}' not found.",
        )
    return project


@router.get(
    "/projects/{project_id}/submissions",
    response_model=List[ProjectSubmissionItem],
)
def get_project_submissions_list(
    project_id: str,
    db: Session = Depends(get_db_session),
) -> Any:
    """Returns historical pipeline submissions for a project."""
    return list_project_submissions(db, project_id)


@router.delete("/projects/submissions/{submission_id}")
def remove_project_submission(
    submission_id: str,
    db: Session = Depends(get_db_session),
) -> Dict[str, Any]:
    """Deletes an individual project submission record."""
    deleted = delete_project_submission(db, submission_id)
    db.commit()
    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Project submission '{submission_id}' not found.",
        )
    return {"status": "ok"}


@router.post("/run/pipeline", response_model=PipelineRunResponse)
def execute_pipeline(
    payload: PipelineRunRequest,
    db: Session = Depends(get_db_session),
) -> PipelineRunResponse:
    """Executes a multi-step DDL+DML SQL pipeline inside an atomic rollback transaction."""
    project = get_project_detail(db, payload.project_id)
    if not project:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Project '{payload.project_id}' not found.",
        )

    step_specs: List[PipelineStepSpec] = []
    for s in project.get("steps") or []:
        expected_obj = s.get("expected_output") or {}
        raw_rows = expected_obj.get("rows") if isinstance(expected_obj, dict) else None
        expected_rows: Optional[List[SqlRow]] = (
            raw_rows if isinstance(raw_rows, list) else None
        )
        step_specs.append(
            {
                "id": str(s["id"]),
                "step_order": int(s["step_order"]),
                "model_name": str(s["model_name"]),
                "layer": str(s["layer"]),
                "title": str(s["title"]),
                "validation_order_by": s.get("validation_order_by"),
                "expected_rows": expected_rows,
            }
        )

    # Full submissions always evaluate every step in the project
    effective_up_to = None if payload.is_submission else payload.up_to_step_order

    result = run_sql_pipeline(
        steps=step_specs,
        step_sqls=payload.steps,
        setup_sql=str(project.get("setup_sql") or ""),
        dialect=payload.dialect,
        up_to_step_order=effective_up_to,
        connection_string=payload.connection_string,
    )

    submission_id: Optional[str] = None
    if payload.is_submission:
        submission_lang = get_sql_engine(payload.dialect).pipeline_label
        submission_id = record_project_submission(
            db=db,
            project_id=payload.project_id,
            language=submission_lang,
            status=result["status"],
            passed_steps=result["passed_steps"],
            total_steps=result["total_steps"],
            runtime_ms=result["runtime_ms"],
            submitted_steps=payload.steps,
        )
        db.commit()

    return PipelineRunResponse(
        passed=result["passed"],
        status=result["status"],
        passed_steps=result["passed_steps"],
        total_steps=result["total_steps"],
        executed_steps=result["executed_steps"],
        runtime_ms=result["runtime_ms"],
        dialect=result["dialect"],
        steps=[PipelineStepRunResult(**step_res) for step_res in result["steps"]],
        error=result["error"],
        submission_id=submission_id,
    )
