import re
from typing import Any, Dict, List, Optional, Protocol, Tuple

from backend.schemas.execute import SqlRow

_BLOCK_COMMENT_RE = re.compile(r"/\*.*?\*/", re.DOTALL)
_LINE_COMMENT_RE = re.compile(r"--[^\r\n]*")


class SqlEngineConnectionError(RuntimeError):
    """Raised when a SQL engine cannot establish a connection (already sanitized)."""


def has_executable_sql(sql: str) -> bool:
    """Returns True if SQL contains non-whitespace tokens outside line and block comments."""
    if not sql or not sql.strip():
        return False
    without_block = _BLOCK_COMMENT_RE.sub("", sql)
    without_line = _LINE_COMMENT_RE.sub("", without_block)
    return bool(without_line.strip())


class SqlEngine(Protocol):
    """Structural dialect adapter contract for transactional SQL execution."""

    dialect: str
    submission_label: str
    pipeline_label: str
    supports_canonical_fallback: bool

    def connect(self, connection_string: Optional[str] = None) -> Any: ...

    def open_cursor(self, conn: Any) -> Any: ...

    def init_session(self, cur: Any) -> None: ...

    def compile_setup_sql(self, setup_sql: str) -> str: ...

    def execute_script(self, cur: Any, sql: str) -> None: ...

    def execute_query_and_fetch(self, cur: Any, sql: str) -> Tuple[List[str], List[SqlRow]]: ...

    def has_executable_sql(self, sql: str) -> bool: ...

    def is_missing_object_error(self, exc: Exception) -> bool: ...

    def format_error(self, exc: Exception) -> str: ...


SQL_ENGINES: Dict[str, SqlEngine] = {}


def register_sql_engine(engine: SqlEngine) -> SqlEngine:
    """Registers a SqlEngine implementation under its canonical dialect key."""
    SQL_ENGINES[engine.dialect] = engine
    return engine


def _ensure_builtin_engines_registered() -> None:
    """Ensures built-in dialect adapters are imported and registered once."""
    if "postgresql" not in SQL_ENGINES:
        import backend.runner.postgres  # noqa: F401
    if "mssql" not in SQL_ENGINES:
        import backend.runner.mssql  # noqa: F401


def get_sql_engine(dialect: str) -> SqlEngine:
    """Returns the registered SqlEngine for the requested SQL dialect."""
    _ensure_builtin_engines_registered()
    key = (dialect or "").strip().lower()
    engine = SQL_ENGINES.get(key)
    if engine is None:
        supported = ", ".join(sorted(SQL_ENGINES.keys()))
        raise ValueError(f"Unsupported SQL dialect '{dialect}'. Registered dialects: {supported}")
    return engine
