from datetime import date, datetime
from decimal import Decimal
import time
from typing import List, Optional, Tuple, TypedDict
import sqlglot
from sqlglot import exp

from backend.runner.sql_engine import SqlEngine, SqlEngineConnectionError
from backend.schemas.execute import SqlCellValue, SqlRow


class SqlSandboxResult(TypedDict):
    passed: bool
    status: str
    runtime_ms: int
    columns: Optional[List[str]]
    rows: Optional[List[SqlRow]]
    expected_rows: Optional[List[SqlRow]]
    diff: Optional[str]
    error: Optional[str]


def to_json_cell(val: object) -> SqlCellValue:
    """Converts DB-API cell values into JSON-safe primitives matching SqlCellValue."""
    if val is None or isinstance(val, (bool, int, float, str)):
        return val
    if isinstance(val, Decimal):
        return float(val)
    if isinstance(val, (date, datetime)):
        return val.isoformat()
    return str(val)


def normalize_cell(val: object) -> SqlCellValue:
    """Normalizes cell values across Decimal, float, int, date, bool, and string types."""
    if val is None:
        return None
    # Temporal values arrive as date/datetime objects from DB drivers but are stored
    # as ISO-8601 strings in test-case fixtures, so both sides must collapse to ISO.
    # datetime is a subclass of date, so this covers both.
    if isinstance(val, (date, datetime)):
        return val.isoformat()
    if isinstance(val, (int, float, Decimal)):
        return round(float(val), 6)
    if isinstance(val, str):
        stripped = val.strip()
        try:
            return round(float(stripped), 6)
        except ValueError:
            pass
        # Normalize ISO-like datetime strings ('YYYY-MM-DD HH:MM:SS' vs 'YYYY-MM-DDTHH:MM:SS')
        if len(stripped) >= 19 and stripped[4:5] == "-" and stripped[10:11] in (" ", "T"):
            try:
                return datetime.fromisoformat(stripped).isoformat()
            except ValueError:
                pass
        return stripped
    if isinstance(val, bool):
        return val
    return str(val)


def evaluate_sql_rows(
    user_rows: List[SqlRow],
    expected_rows: Optional[List[SqlRow]],
) -> Tuple[bool, str, Optional[str]]:
    """Compares normalized user query rows against expected fixture rows."""
    if expected_rows is None:
        return (
            False,
            "Executed (No Verification Fixture)",
            "No canonical solution or expected dataset provided to verify correctness.",
        )

    normalized_user = [
        {k.lower(): normalize_cell(v) for k, v in row.items()}
        for row in user_rows
    ]
    normalized_exp = [
        {k.lower(): normalize_cell(v) for k, v in row.items()}
        for row in expected_rows
    ]

    if len(normalized_user) != len(normalized_exp):
        return (
            False,
            "Wrong Answer",
            (
                f"Row count mismatch: expected {len(normalized_exp)} rows, "
                f"got {len(normalized_user)} rows."
            ),
        )
    if normalized_user != normalized_exp:
        return (
            False,
            "Wrong Answer",
            "Row values mismatch between user output and expected dataset.",
        )
    return (True, "Accepted", None)


def transpile_setup_sql(
    setup_sql: str,
    target_dialect: str,
    source_dialect: str = "postgres",
    strip_temp: bool = True,
) -> str:
    """Transpiles problem setup DDL/INSERT SQL into the target dialect via sqlglot AST.

    When strip_temp is True, removes TEMP/TEMPORARY table properties so target engines
    (such as SQL Server) create normal tables inside the rollback transaction instead of
    renaming them (e.g. '#Table'), keeping user table references intact.
    """
    if not setup_sql or not setup_sql.strip():
        return ""

    compiled: List[str] = []
    for stmt in sqlglot.parse(setup_sql, read=source_dialect):
        if stmt is None:
            continue
        if strip_temp and isinstance(stmt, exp.Create):
            props = stmt.args.get("properties")
            if props is not None:
                props.set(
                    "expressions",
                    [
                        e
                        for e in props.expressions
                        if not isinstance(e, exp.TemporaryProperty)
                    ],
                )
        compiled.append(stmt.sql(dialect=target_dialect))
    return ";\n".join(compiled) + (";" if compiled else "")


def execute_sql_query(
    engine: SqlEngine,
    user_sql: str,
    setup_sql: Optional[str] = None,
    canonical_sql: Optional[str] = None,
    expected_rows: Optional[List[SqlRow]] = None,
    connection_string: Optional[str] = None,
) -> SqlSandboxResult:
    """Executes a single analytical SQL query inside BEGIN ... ROLLBACK via any SqlEngine."""
    try:
        conn = engine.connect(connection_string=connection_string)
    except SqlEngineConnectionError as exc:
        return {
            "passed": False,
            "status": "Runtime Error",
            "runtime_ms": 0,
            "columns": None,
            "rows": None,
            "expected_rows": expected_rows,
            "diff": None,
            "error": str(exc),
        }

    cur = engine.open_cursor(conn)
    try:
        engine.init_session(cur)

        if setup_sql and setup_sql.strip():
            compiled_setup = engine.compile_setup_sql(setup_sql)
            if compiled_setup:
                engine.execute_script(cur, compiled_setup)

        start_time = time.perf_counter()
        user_cols, user_rows = engine.execute_query_and_fetch(cur, user_sql)
        elapsed_ms = int((time.perf_counter() - start_time) * 1000)

        exp_rows = expected_rows
        if (
            not exp_rows
            and engine.supports_canonical_fallback
            and canonical_sql
            and canonical_sql.strip()
        ):
            _, exp_rows = engine.execute_query_and_fetch(cur, canonical_sql)

        passed, status, diff = evaluate_sql_rows(user_rows, exp_rows)

        return {
            "passed": passed,
            "status": status,
            "runtime_ms": max(elapsed_ms, 1),
            "columns": user_cols,
            "rows": user_rows,
            "expected_rows": exp_rows,
            "diff": diff,
            "error": None,
        }
    except Exception as exc:
        return {
            "passed": False,
            "status": "Runtime Error",
            "runtime_ms": 0,
            "columns": None,
            "rows": None,
            "expected_rows": expected_rows,
            "diff": None,
            "error": engine.format_error(exc),
        }
    finally:
        for action in (conn.rollback, cur.close, conn.close):
            try:
                action()
            except Exception:
                pass
