import re
import time
from typing import Dict, List, Optional, Sequence, TypedDict

from backend.runner.mssql import split_tsql_batches
from backend.runner.sql_engine import (
    SqlEngine,
    SqlEngineConnectionError,
    get_sql_engine,
)
from backend.runner.sql_utils import evaluate_sql_rows
from backend.schemas.execute import SqlRow

__all__ = [
    "PipelineRunResult",
    "PipelineStepResult",
    "PipelineStepSpec",
    "run_sql_pipeline",
    "split_tsql_batches",
    "validate_order_by",
    "validate_sql_identifier",
]

_IDENT_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
_ORDER_CLAUSE_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*(?:\s+(?:ASC|DESC))?$", re.IGNORECASE)


class PipelineStepSpec(TypedDict):
    id: str
    step_order: int
    model_name: str
    layer: str
    title: str
    validation_order_by: Optional[str]
    expected_rows: Optional[List[SqlRow]]


class PipelineStepResult(TypedDict):
    step_id: str
    step_order: int
    model_name: str
    layer: str
    title: str
    passed: bool
    status: str
    runtime_ms: int
    columns: Optional[List[str]]
    rows: Optional[List[SqlRow]]
    expected_rows: Optional[List[SqlRow]]
    diff: Optional[str]
    error: Optional[str]


class PipelineRunResult(TypedDict):
    passed: bool
    status: str
    passed_steps: int
    total_steps: int
    executed_steps: int
    runtime_ms: int
    dialect: str
    steps: List[PipelineStepResult]
    error: Optional[str]


def validate_sql_identifier(name: str) -> str:
    """Validates a SQL table or column identifier against a strict allowlist."""
    cleaned = (name or "").strip()
    if not _IDENT_RE.match(cleaned):
        raise ValueError(f"Invalid SQL identifier: {name!r}")
    return cleaned


def validate_order_by(order_by: Optional[str]) -> Optional[str]:
    """Validates a comma-separated ORDER BY clause against strict identifier rules."""
    if not order_by or not order_by.strip():
        return None
    parts: List[str] = []
    for raw_clause in order_by.split(","):
        clause = " ".join(raw_clause.strip().split())
        if not clause or not _ORDER_CLAUSE_RE.match(clause):
            raise ValueError(f"Invalid ORDER BY clause: {order_by!r}")
        tokens = clause.split(" ")
        if len(tokens) == 2:
            parts.append(f"{tokens[0]} {tokens[1].upper()}")
        else:
            parts.append(tokens[0])
    return ", ".join(parts)


def _build_select_query(model_name: str, order_by: Optional[str]) -> str:
    safe_model = validate_sql_identifier(model_name)
    safe_order = validate_order_by(order_by)
    if safe_order:
        return f"SELECT * FROM {safe_model} ORDER BY {safe_order};"
    return f"SELECT * FROM {safe_model};"


def _make_step_result(
    step: PipelineStepSpec,
    *,
    passed: bool,
    status: str,
    runtime_ms: int = 0,
    columns: Optional[List[str]] = None,
    rows: Optional[List[SqlRow]] = None,
    diff: Optional[str] = None,
    error: Optional[str] = None,
) -> PipelineStepResult:
    return {
        "step_id": step["id"],
        "step_order": step["step_order"],
        "model_name": step["model_name"],
        "layer": step["layer"],
        "title": step["title"],
        "passed": passed,
        "status": status,
        "runtime_ms": runtime_ms,
        "columns": columns,
        "rows": rows,
        "expected_rows": step["expected_rows"],
        "diff": diff,
        "error": error,
    }


def _make_error_result(
    ordered_steps: Sequence[PipelineStepSpec],
    dialect: str,
    error_message: str,
    target_order: int,
) -> PipelineRunResult:
    executed_count = sum(1 for s in ordered_steps if s["step_order"] <= target_order)
    step_results: List[PipelineStepResult] = []
    for step in ordered_steps:
        if step["step_order"] <= target_order:
            step_results.append(
                _make_step_result(step, passed=False, status="Runtime Error", error=error_message)
            )
        else:
            step_results.append(_make_step_result(step, passed=False, status="Skipped"))
    return {
        "passed": False,
        "status": "Runtime Error",
        "passed_steps": 0,
        "total_steps": len(ordered_steps),
        "executed_steps": executed_count,
        "runtime_ms": 0,
        "dialect": dialect,
        "steps": step_results,
        "error": error_message,
    }


def _finalize_run_result(
    step_results: List[PipelineStepResult],
    total_steps: int,
    executed_steps: int,
    total_runtime_ms: int,
    dialect: str,
) -> PipelineRunResult:
    executed = [r for r in step_results if r["status"] != "Skipped"]
    passed_steps = sum(1 for r in executed if r["passed"])
    has_runtime_error = any(r["status"] == "Runtime Error" for r in executed)
    has_wrong_answer = any(r["status"] == "Wrong Answer" for r in executed)

    if has_runtime_error:
        overall_status = "Runtime Error"
        overall_passed = False
    elif has_wrong_answer:
        overall_status = "Wrong Answer"
        overall_passed = False
    else:
        overall_status = "Accepted"
        overall_passed = executed_steps > 0 and passed_steps == executed_steps

    return {
        "passed": overall_passed,
        "status": overall_status,
        "passed_steps": passed_steps,
        "total_steps": total_steps,
        "executed_steps": executed_steps,
        "runtime_ms": max(total_runtime_ms, 1) if executed_steps > 0 else 0,
        "dialect": dialect,
        "steps": step_results,
        "error": None,
    }


def run_sql_pipeline(
    steps: Sequence[PipelineStepSpec],
    step_sqls: Dict[str, str],
    setup_sql: str,
    dialect: str = "postgresql",
    up_to_step_order: Optional[int] = None,
    connection_string: Optional[str] = None,
    engine: Optional[SqlEngine] = None,
) -> PipelineRunResult:
    """Executes a multi-step DDL+DML SQL pipeline atomically inside BEGIN ... ROLLBACK."""
    active_engine = engine if engine is not None else get_sql_engine(dialect)
    ordered_steps = sorted(steps, key=lambda s: s["step_order"])
    if not ordered_steps:
        return {
            "passed": False,
            "status": "Runtime Error",
            "passed_steps": 0,
            "total_steps": 0,
            "executed_steps": 0,
            "runtime_ms": 0,
            "dialect": active_engine.dialect,
            "steps": [],
            "error": "Project contains no executable steps.",
        }

    # Validate all identifiers up front so unsafe metadata fails fast before touching any DB
    for step in ordered_steps:
        validate_sql_identifier(step["model_name"])
        validate_order_by(step["validation_order_by"])

    target_order = (
        up_to_step_order
        if up_to_step_order is not None
        else ordered_steps[-1]["step_order"]
    )

    try:
        conn = active_engine.connect(connection_string=connection_string)
    except SqlEngineConnectionError as exc:
        return _make_error_result(ordered_steps, active_engine.dialect, str(exc), target_order)

    cur = active_engine.open_cursor(conn)
    results: List[PipelineStepResult] = []
    total_ms = 0
    executed_count = 0
    blocked_by: Optional[str] = None

    try:
        active_engine.init_session(cur)

        if setup_sql and setup_sql.strip():
            try:
                compiled_setup = active_engine.compile_setup_sql(setup_sql)
                if compiled_setup:
                    active_engine.execute_script(cur, compiled_setup)
            except Exception as exc:
                return _make_error_result(
                    ordered_steps,
                    active_engine.dialect,
                    f"Project setup_sql failed: {active_engine.format_error(exc)}",
                    target_order,
                )

        for step in ordered_steps:
            if step["step_order"] > target_order:
                results.append(_make_step_result(step, passed=False, status="Skipped"))
                continue

            executed_count += 1
            if blocked_by is not None:
                results.append(
                    _make_step_result(
                        step,
                        passed=False,
                        status="Blocked (Upstream Error)",
                        error=f"Blocked because upstream {blocked_by} failed.",
                    )
                )
                continue

            step_sql = step_sqls.get(step["id"], "")
            if not active_engine.has_executable_sql(step_sql):
                msg = (
                    f"Target table or view '{step['model_name']}' was not created "
                    f"by Step {step['step_order']}."
                )
                results.append(
                    _make_step_result(step, passed=False, status="Runtime Error", error=msg)
                )
                blocked_by = f"Step {step['step_order']} ({step['model_name']})"
                continue

            step_start = time.perf_counter()
            try:
                active_engine.execute_script(cur, step_sql)
                select_sql = _build_select_query(
                    step["model_name"], step["validation_order_by"]
                )
                try:
                    cols, rows = active_engine.execute_query_and_fetch(cur, select_sql)
                except Exception as select_exc:
                    if active_engine.is_missing_object_error(select_exc):
                        raise RuntimeError(
                            f"Target table or view '{step['model_name']}' was not created "
                            f"by Step {step['step_order']}."
                        ) from select_exc
                    raise

                elapsed_ms = max(int((time.perf_counter() - step_start) * 1000), 1)
                total_ms += elapsed_ms

                passed, status, diff = evaluate_sql_rows(rows, step["expected_rows"])
                results.append(
                    _make_step_result(
                        step,
                        passed=passed,
                        status=status,
                        runtime_ms=elapsed_ms,
                        columns=cols,
                        rows=rows,
                        diff=diff,
                    )
                )
            except Exception as exc:
                elapsed_ms = int((time.perf_counter() - step_start) * 1000)
                total_ms += elapsed_ms
                results.append(
                    _make_step_result(
                        step,
                        passed=False,
                        status="Runtime Error",
                        runtime_ms=elapsed_ms,
                        error=active_engine.format_error(exc),
                    )
                )
                blocked_by = f"Step {step['step_order']} ({step['model_name']})"

        return _finalize_run_result(
            results, len(ordered_steps), executed_count, total_ms, active_engine.dialect
        )
    finally:
        for action in (conn.rollback, cur.close, conn.close):
            try:
                action()
            except Exception:
                pass
