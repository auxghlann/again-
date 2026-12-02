import time
from typing import List, Optional
import psycopg2
from psycopg2.extras import RealDictCursor

from backend.db.database import DATABASE_URL
from backend.runner.sql_utils import (
    SqlSandboxResult,
    evaluate_sql_rows,
    normalize_cell as _normalize_cell,
)
from backend.schemas.execute import SqlRow

__all__ = [
    "SqlSandboxResult",
    "_normalize_cell",
    "check_postgres_connection",
    "run_sql_sandbox",
]


def check_postgres_connection() -> bool:
    """Checks if the PostgreSQL execution target is reachable."""
    try:
        target_url = DATABASE_URL.replace("+psycopg2", "")
        conn = psycopg2.connect(target_url, connect_timeout=2)
        conn.close()
        return True
    except Exception:
        return False


def run_sql_sandbox(
    user_sql: str,
    setup_sql: Optional[str] = None,
    canonical_sql: Optional[str] = None,
    expected_rows: Optional[List[SqlRow]] = None,
) -> SqlSandboxResult:
    """Executes SQL in a strict BEGIN ... ROLLBACK transaction and validates results."""
    # 1. Connect to PostgreSQL
    try:
        target_url = DATABASE_URL.replace("+psycopg2", "")
        conn = psycopg2.connect(target_url, connect_timeout=5)
    except psycopg2.OperationalError as e:
        return {
            "passed": False,
            "status": "Runtime Error",
            "runtime_ms": 0,
            "columns": None,
            "rows": None,
            "expected_rows": None,
            "diff": None,
            "error": (
                f"PostgreSQL target is unreachable. "
                f"Ensure PostgreSQL is running. Details: {e}"
            ),
        }

    conn.autocommit = False
    cur = conn.cursor(cursor_factory=RealDictCursor)

    try:
        # 2. Run Setup SQL if present
        if setup_sql and setup_sql.strip():
            cur.execute(setup_sql)

        # 3. Execute User Query & measure duration
        start_time = time.perf_counter()
        cur.execute(user_sql)
        elapsed_ms = int((time.perf_counter() - start_time) * 1000)

        # Retrieve columns & rows if query returns data
        user_rows: List[SqlRow] = []
        user_cols: List[str] = []
        if cur.description:
            user_cols = [desc[0] for desc in cur.description]
            fetched = cur.fetchall()
            user_rows = [dict(row) for row in fetched]

        # 4. Determine Expected Output
        exp_rows = expected_rows
        if not exp_rows and canonical_sql and canonical_sql.strip():
            cur.execute(canonical_sql)
            if cur.description:
                exp_rows = [dict(r) for r in cur.fetchall()]

        # 5. Evaluate Correctness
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
            "error": str(exc).strip(),
        }
    finally:
        # Always rollback changes to guarantee execution isolation
        try:
            conn.rollback()
            cur.close()
            conn.close()
        except Exception:
            pass
