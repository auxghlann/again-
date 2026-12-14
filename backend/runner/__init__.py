"""Execution sandboxes and dialect registry for SQL and Python."""

from backend.runner.sql_engine import (
    SQL_ENGINES,
    SqlEngine,
    SqlEngineConnectionError,
    get_sql_engine,
    register_sql_engine,
)

__all__ = [
    "SQL_ENGINES",
    "SqlEngine",
    "SqlEngineConnectionError",
    "get_sql_engine",
    "register_sql_engine",
]
