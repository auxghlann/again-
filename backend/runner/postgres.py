from typing import Any, List, Optional, Tuple
import psycopg2
from psycopg2.extras import RealDictCursor

from backend.db.database import DATABASE_URL
from backend.runner.sql_engine import (
    SqlEngineConnectionError,
    has_executable_sql,
    register_sql_engine,
)
from backend.runner.sql_utils import (
    SqlSandboxResult,
    execute_sql_query,
    normalize_cell as _normalize_cell,
    to_json_cell,
)
from backend.schemas.execute import SqlRow

__all__ = [
    "PostgresEngine",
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


class PostgresEngine:
    """Stateless PostgreSQL dialect adapter implementing SqlEngine."""

    dialect = "postgresql"
    submission_label = "SQL"
    pipeline_label = "PostgreSQL"
    supports_canonical_fallback = True

    def connect(self, connection_string: Optional[str] = None) -> Any:
        try:
            target_url = (connection_string or DATABASE_URL).replace("+psycopg2", "")
            conn = psycopg2.connect(target_url, connect_timeout=5)
            conn.autocommit = False
            return conn
        except psycopg2.OperationalError as exc:
            raise SqlEngineConnectionError(
                "PostgreSQL target is unreachable. "
                f"Ensure PostgreSQL is running. Details: {exc}"
            ) from exc

    def open_cursor(self, conn: Any) -> Any:
        return conn.cursor(cursor_factory=RealDictCursor)

    def init_session(self, cur: Any) -> None:
        return None

    def compile_setup_sql(self, setup_sql: str) -> str:
        return setup_sql

    def execute_script(self, cur: Any, sql: str) -> None:
        cur.execute(sql)

    def execute_query_and_fetch(self, cur: Any, sql: str) -> Tuple[List[str], List[SqlRow]]:
        cur.execute(sql)
        if not cur.description:
            return [], []
        cols = [desc[0] for desc in cur.description]
        fetched = cur.fetchall()
        rows: List[SqlRow] = [
            {col: to_json_cell(dict(row).get(col)) for col in cols}
            for row in fetched
        ]
        return cols, rows

    def has_executable_sql(self, sql: str) -> bool:
        return has_executable_sql(sql)

    def is_missing_object_error(self, exc: Exception) -> bool:
        if getattr(exc, "pgcode", None) == "42P01":
            return True
        return "does not exist" in str(exc).lower()

    def format_error(self, exc: Exception) -> str:
        return str(exc).strip()


POSTGRES_ENGINE = register_sql_engine(PostgresEngine())


def run_sql_sandbox(
    user_sql: str,
    setup_sql: Optional[str] = None,
    canonical_sql: Optional[str] = None,
    expected_rows: Optional[List[SqlRow]] = None,
) -> SqlSandboxResult:
    """Executes PostgreSQL SQL in a strict BEGIN ... ROLLBACK transaction."""
    return execute_sql_query(
        engine=POSTGRES_ENGINE,
        user_sql=user_sql,
        setup_sql=setup_sql,
        canonical_sql=canonical_sql,
        expected_rows=expected_rows,
    )
