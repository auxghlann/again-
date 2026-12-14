from typing import Any, Dict, List, Optional
import uuid
import sqlalchemy as sa
from sqlalchemy.orm import Session

from backend.db.models import Project, ProjectStep, ProjectSubmission
from backend.utils import safe_json_loads


def list_projects(db: Session) -> List[Dict[str, Any]]:
    """Returns all real-world projects with step counts, solved flags, and submission counts."""
    step_counts = (
        sa.select(
            ProjectStep.project_id,
            sa.func.count(ProjectStep.id).label("total_steps"),
        )
        .group_by(ProjectStep.project_id)
        .subquery()
    )

    sub_stats = (
        sa.select(
            ProjectSubmission.project_id,
            sa.func.count(ProjectSubmission.id).label("submission_count"),
            sa.func.max(
                sa.case((ProjectSubmission.status == "Accepted", 1), else_=0)
            ).label("solved"),
        )
        .group_by(ProjectSubmission.project_id)
        .subquery()
    )

    stmt = (
        sa.select(
            Project,
            sa.func.coalesce(step_counts.c.total_steps, 0).label("total_steps"),
            sa.func.coalesce(sub_stats.c.submission_count, 0).label("submission_count"),
            sa.func.coalesce(sub_stats.c.solved, 0).label("solved"),
        )
        .outerjoin(step_counts, Project.id == step_counts.c.project_id)
        .outerjoin(sub_stats, Project.id == sub_stats.c.project_id)
        .order_by(Project.order_index.asc(), Project.title.asc())
    )
    rows = db.execute(stmt).all()
    return [
        {
            "id": r.Project.id,
            "title": r.Project.title,
            "subtitle": r.Project.subtitle,
            "domain": r.Project.domain,
            "difficulty": r.Project.difficulty,
            "language": r.Project.language,
            "tags": safe_json_loads(r.Project.tags_json, default=[]),
            "order_index": r.Project.order_index,
            "total_steps": int(r.total_steps),
            "solved": bool(r.solved),
            "submission_count": int(r.submission_count),
        }
        for r in rows
    ]


def get_project_detail(db: Session, project_id: str) -> Optional[Dict[str, Any]]:
    """Returns full project details including source tables and ordered pipeline steps."""
    project = db.get(Project, project_id)
    if not project:
        return None

    steps_stmt = (
        sa.select(ProjectStep)
        .where(ProjectStep.project_id == project_id)
        .order_by(ProjectStep.step_order.asc())
    )
    step_rows = db.scalars(steps_stmt).all()

    solved_exists = db.scalar(
        sa.select(sa.func.count(ProjectSubmission.id))
        .where(
            ProjectSubmission.project_id == project_id,
            ProjectSubmission.status == "Accepted",
        )
    )

    steps = [
        {
            "id": s.id,
            "project_id": s.project_id,
            "step_order": s.step_order,
            "model_name": s.model_name,
            "layer": s.layer,
            "depends_on": safe_json_loads(s.depends_on_json, default=[]),
            "title": s.title,
            "description_md": s.description_md,
            "starter_code": s.starter_code,
            "canonical_sql": s.canonical_sql,
            "validation_order_by": s.validation_order_by,
            "expected_output": safe_json_loads(s.expected_output_json, default={}),
        }
        for s in step_rows
    ]

    return {
        "id": project.id,
        "title": project.title,
        "subtitle": project.subtitle,
        "domain": project.domain,
        "difficulty": project.difficulty,
        "language": project.language,
        "tags": safe_json_loads(project.tags_json, default=[]),
        "overview_md": project.overview_md,
        "setup_sql": project.setup_sql,
        "source_tables": safe_json_loads(project.source_tables_json, default=[]),
        "order_index": project.order_index,
        "solved": bool(solved_exists and solved_exists > 0),
        "steps": steps,
    }


def list_project_submissions(db: Session, project_id: str) -> List[Dict[str, Any]]:
    """Returns historical pipeline submissions for a project, most recent first."""
    stmt = (
        sa.select(ProjectSubmission)
        .where(ProjectSubmission.project_id == project_id)
        .order_by(ProjectSubmission.created_at.desc(), ProjectSubmission.id.desc())
    )
    rows = db.scalars(stmt).all()
    return [
        {
            "id": r.id,
            "project_id": r.project_id,
            "language": r.language,
            "status": r.status,
            "passed_steps": r.passed_steps,
            "total_steps": r.total_steps,
            "runtime_ms": r.runtime_ms,
            "submitted_steps": safe_json_loads(r.submitted_steps_json, default={}),
            "created_at": str(r.created_at),
        }
        for r in rows
    ]


def record_project_submission(
    db: Session,
    project_id: str,
    language: str,
    status: str,
    passed_steps: int,
    total_steps: int,
    runtime_ms: int,
    submitted_steps: Dict[str, str],
    submission_id: Optional[str] = None,
) -> str:
    """Records a full pipeline submission attempt and returns its UUID."""
    sub_id = submission_id or str(uuid.uuid4())
    sub = ProjectSubmission(
        id=sub_id,
        project_id=project_id,
        language=language,
        status=status,
        passed_steps=passed_steps,
        total_steps=total_steps,
        runtime_ms=runtime_ms,
        submitted_steps_json=submitted_steps,
    )
    db.add(sub)
    db.flush()
    return sub_id


def delete_project_submission(db: Session, submission_id: str) -> bool:
    """Deletes an individual project submission record."""
    sub = db.get(ProjectSubmission, submission_id)
    if not sub:
        return False
    db.delete(sub)
    db.flush()
    return True
