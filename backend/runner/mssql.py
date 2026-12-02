import os
import re
import time
from typing import List, Optional, TypedDict
import mssql_python

from backend.runner.sql_utils import (
    SqlSandboxResult,
    evaluate_sql_rows,
    to_json_cell,
    transpile_setup_sql,
)
from backend.schemas.execute import SqlRow

_PWD_PATTERN = re.compile(
    r"(?i)(^|[;\s])(pwd|password)\s*=\s*(\{[^}]*\}|[^;]*)"
)


class MssqlConnectionStatus(TypedDict):
    connected: bool
    server_version: Optional[str]
    error: Optional[str]


def mask_connection_string(text: str) -> str:
    """Redacts PWD/Password values from connection strings or driver error messages."""
    return _PWD_PATTERN.sub(r"\1\2=***", text)


def resolve_mssql_connection_string(
    connection_string: Optional[str] = None,
) -> Optional[str]:
    """Resolves the active MSSQL connection string from explicit input or environment."""
    candidate = (connection_string or "").strip()
    if candidate:
        return candidate
    env_candidate = os.getenv("MSSQL_CONNECTION_STRING", "").strip()
    return env_candidate or None


def check_mssql_connection(
    connection_string: Optional[str] = None,
) -> MssqlConnectionStatus:
    """Verifies connectivity to an external SQL Server instance via SELECT @@VERSION."""
    conn_str = resolve_mssql_connection_string(connection_string)
    if not conn_str:
        return {
            "connected": False,
            "server_version": None,
            "error": (
                "No MSSQL connection string provided. Enter one in Workspace Settings "
                "or set MSSQL_CONNECTION_STRING."
            ),
        }

    conn = None
    cur = None
    try:
        conn = mssql_python.connect(conn_str, timeout=5, autocommit=True)
        cur = conn.cursor()
        cur.execute("SELECT @@VERSION")
        row = cur.fetchone()
        raw_version = str(row[0]) if row and row[0] is not None else "Connected"
        first_line = raw_version.splitlines()[0].strip()
        return {
            "connected": True,
            "server_version": first_line,
            "error": None,
        }
    except Exception as exc:
        return {
            "connected": False,
            "server_version": None,
            "error": mask_connection_string(str(exc).strip()),
        }
    finally:
        for resource in (cur, conn):
            if resource is not None:
                try:
                    resource.close()
                except Exception:
                    pass


def run_mssql_sandbox(
    user_sql: str,
    setup_sql: Optional[str] = None,
    expected_rows: Optional[List[SqlRow]] = None,
    connection_string: Optional[str] = None,
) -> SqlSandboxResult:
    """Executes T-SQL inside an isolated BEGIN TRAN ... ROLLBACK transaction on MSSQL."""
    conn_str = resolve_mssql_connection_string(connection_string)
    if not conn_str:
        return {
            "passed": False,
            "status": "Runtime Error",
            "runtime_ms": 0,
            "columns": None,
            "rows": None,
            "expected_rows": expected_rows,
            "diff": None,
            "error": (
                "MSSQL connection string is not configured. Open Workspace Settings "
                "to add your SQL Server connection string (or set MSSQL_CONNECTION_STRING)."
            ),
        }

    try:
        conn = mssql_python.connect(conn_str, timeout=5, autocommit=False)
    except Exception as exc:
        return {
            "passed": False,
            "status": "Runtime Error",
            "runtime_ms": 0,
            "columns": None,
            "rows": None,
            "expected_rows": expected_rows,
            "diff": None,
            "error": (
                "SQL Server target is unreachable. Verify your server is running and "
                f"check your connection string. Details: {mask_connection_string(str(exc).strip())}"
            ),
        }

    cur = conn.cursor()

    try:
        # Ensure runtime errors abort cleanly and intermediate DML row counts do not mask SELECT results
        cur.execute("SET XACT_ABORT ON; SET NOCOUNT ON;")

        # Transpile PostgreSQL problem setup DDL/INSERTs into T-SQL via sqlglot
        if setup_sql and setup_sql.strip():
            tsql_setup = transpile_setup_sql(
                setup_sql,
                target_dialect="tsql",
                source_dialect="postgres",
                strip_temp=True,
            )
            if tsql_setup:
                cur.execute(tsql_setup)

        # Execute user T-SQL query and measure duration
        start_time = time.perf_counter()
        cur.execute(user_sql)

        user_rows: List[SqlRow] = []
        user_cols: List[str] = []
        while True:
            if cur.description:
                user_cols = [
                    desc[0] if desc[0] else f"col_{idx + 1}"
                    for idx, desc in enumerate(cur.description)
                ]
                fetched = cur.fetchall()
                user_rows = [
                    {
                        col: to_json_cell(val)
                        for col, val in zip(user_cols, row)
                    }
                    for row in fetched
                ]
            if not cur.nextset():
                break

        elapsed_ms = int((time.perf_counter() - start_time) * 1000)

        passed, status, diff = evaluate_sql_rows(user_rows, expected_rows)

        return {
            "passed": passed,
            "status": status,
            "runtime_ms": max(elapsed_ms, 1),
            "columns": user_cols,
            "rows": user_rows,
            "expected_rows": expected_rows,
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
            "error": mask_connection_string(str(exc).strip()),
        }
    finally:
        # Always rollback changes so zero tables or rows persist in the user's SQL Server DB
        try:
            conn.rollback()
        except Exception:
            pass
        try:
            cur.close()
        except Exception:
            pass
        try:
            conn.close()
        except Exception:
            pass
