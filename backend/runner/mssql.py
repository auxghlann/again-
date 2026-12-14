import os
import re
from typing import Any, List, Optional, Tuple, TypedDict
import mssql_python

from backend.runner.sql_engine import (
    SqlEngineConnectionError,
    has_executable_sql,
    register_sql_engine,
)
from backend.runner.sql_utils import (
    SqlSandboxResult,
    execute_sql_query,
    to_json_cell,
    transpile_setup_sql,
)
from backend.schemas.execute import SqlRow

_PWD_PATTERN = re.compile(
    r"(?i)(^|[;\s])(pwd|password)\s*=\s*(\{[^}]*\}|[^;]*)"
)
_GO_LINE_RE = re.compile(r"^\s*GO(?:\s*--.*)?\s*$", re.IGNORECASE)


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


def split_tsql_batches(sql: str) -> List[str]:
    """Splits a T-SQL script on standalone GO lines while respecting strings and comments."""
    if not sql or not sql.strip():
        return []

    batches: List[str] = []
    current_lines: List[str] = []
    in_single_quote = False
    in_block_comment = False

    for line in sql.splitlines():
        if not in_single_quote and not in_block_comment and _GO_LINE_RE.match(line):
            batch = "\n".join(current_lines).strip()
            if batch:
                batches.append(batch)
            current_lines = []
            continue

        current_lines.append(line)

        # Advance lexical state across this line so GO inside strings/comments is ignored
        i = 0
        n = len(line)
        while i < n:
            ch = line[i]
            nxt = line[i + 1] if i + 1 < n else ""
            if in_single_quote:
                if ch == "'":
                    if nxt == "'":
                        i += 2
                        continue
                    in_single_quote = False
                i += 1
            elif in_block_comment:
                if ch == "*" and nxt == "/":
                    in_block_comment = False
                    i += 2
                    continue
                i += 1
            else:
                if ch == "-" and nxt == "-":
                    break
                if ch == "/" and nxt == "*":
                    in_block_comment = True
                    i += 2
                    continue
                if ch == "'":
                    in_single_quote = True
                i += 1

    tail = "\n".join(current_lines).strip()
    if tail:
        batches.append(tail)
    return batches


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


def _drain_cursor(cur: Any) -> None:
    while cur.nextset() is True:
        pass


class MssqlEngine:
    """Stateless SQL Server (T-SQL) dialect adapter implementing SqlEngine."""

    dialect = "mssql"
    submission_label = "T-SQL"
    pipeline_label = "T-SQL"
    supports_canonical_fallback = False

    def connect(self, connection_string: Optional[str] = None) -> Any:
        conn_str = resolve_mssql_connection_string(connection_string)
        if not conn_str:
            raise SqlEngineConnectionError(
                "MSSQL connection string is not configured. Open Workspace Settings "
                "to add your SQL Server connection string (or set MSSQL_CONNECTION_STRING)."
            )
        try:
            return mssql_python.connect(conn_str, timeout=5, autocommit=False)
        except Exception as exc:
            raise SqlEngineConnectionError(
                "SQL Server target is unreachable. Verify your server is running and "
                f"check your connection string. Details: {mask_connection_string(str(exc).strip())}"
            ) from exc

    def open_cursor(self, conn: Any) -> Any:
        return conn.cursor()

    def init_session(self, cur: Any) -> None:
        cur.execute("SET XACT_ABORT ON; SET NOCOUNT ON;")

    def compile_setup_sql(self, setup_sql: str) -> str:
        return transpile_setup_sql(
            setup_sql,
            target_dialect="tsql",
            source_dialect="postgres",
            strip_temp=True,
        )

    def execute_script(self, cur: Any, sql: str) -> None:
        batches = [b for b in split_tsql_batches(sql) if has_executable_sql(b)]
        for batch in batches:
            cur.execute(batch)
            _drain_cursor(cur)

    def execute_query_and_fetch(self, cur: Any, sql: str) -> Tuple[List[str], List[SqlRow]]:
        batches = [b for b in split_tsql_batches(sql) if has_executable_sql(b)] or [sql]
        cols: List[str] = []
        rows: List[SqlRow] = []
        for batch in batches:
            cur.execute(batch)
            while True:
                if cur.description:
                    cols = [
                        desc[0] if desc[0] else f"col_{idx + 1}"
                        for idx, desc in enumerate(cur.description)
                    ]
                    fetched = cur.fetchall()
                    rows = [
                        {col: to_json_cell(val) for col, val in zip(cols, row)}
                        for row in fetched
                    ]
                if cur.nextset() is not True:
                    break
        return cols, rows

    def has_executable_sql(self, sql: str) -> bool:
        return any(has_executable_sql(b) for b in split_tsql_batches(sql))

    def is_missing_object_error(self, exc: Exception) -> bool:
        return "invalid object name" in str(exc).lower()

    def format_error(self, exc: Exception) -> str:
        return mask_connection_string(str(exc).strip())


MSSQL_ENGINE = register_sql_engine(MssqlEngine())


def run_mssql_sandbox(
    user_sql: str,
    setup_sql: Optional[str] = None,
    expected_rows: Optional[List[SqlRow]] = None,
    connection_string: Optional[str] = None,
) -> SqlSandboxResult:
    """Executes T-SQL inside an isolated BEGIN TRAN ... ROLLBACK transaction on MSSQL."""
    return execute_sql_query(
        engine=MSSQL_ENGINE,
        user_sql=user_sql,
        setup_sql=setup_sql,
        expected_rows=expected_rows,
        connection_string=connection_string,
    )
