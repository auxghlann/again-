from datetime import date, datetime
from decimal import Decimal
from typing import List, Optional, Tuple, TypedDict
import sqlglot
from sqlglot import exp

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
        try:
            return round(float(val), 6)
        except ValueError:
            return val.strip()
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
