from datetime import date, datetime
from decimal import Decimal
import glob
import importlib.util
from pathlib import Path
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

from backend.app import app
from backend.runner.mssql import (
    check_mssql_connection,
    mask_connection_string,
    run_mssql_sandbox,
)
from backend.runner.sql_utils import to_json_cell, transpile_setup_sql
from backend.schemas.execute import SqlRunRequest


def test_transpile_setup_sql_to_tsql_types_and_literals():
    setup_sql = """
    CREATE TEMP TABLE Inventory (
        item_id INT PRIMARY KEY,
        item_name VARCHAR(100),
        notes TEXT,
        updated_at TIMESTAMP,
        is_discontinued BOOLEAN
    );
    INSERT INTO Inventory (item_id, item_name, notes, updated_at, is_discontinued) VALUES
    (101, 'Wireless Mouse', 'status: true; false; text', '2025-01-10 14:30:00', false),
    (102, 'Desk Pad', 'discontinued', '2025-01-11 09:00:00', true);
    """

    tsql = transpile_setup_sql(setup_sql, target_dialect="tsql")
    upper = tsql.upper()

    assert "CREATE TABLE INVENTORY" in upper
    assert "#INVENTORY" not in upper
    assert "TEMP " not in upper
    assert "VARCHAR(MAX)" in upper
    assert "DATETIME2" in upper
    assert "BIT" in upper
    # String literal content must stay completely intact
    assert "'status: true; false; text'" in tsql
    assert ", 0)" in tsql
    assert ", 1)" in tsql


def test_transpile_setup_sql_supports_other_dialects():
    setup_sql = "CREATE TEMP TABLE T (id INT PRIMARY KEY, flag BOOLEAN);"
    duck = transpile_setup_sql(setup_sql, target_dialect="duckdb")
    sqlite = transpile_setup_sql(setup_sql, target_dialect="sqlite")

    assert "BOOLEAN" in duck.upper()
    assert "INTEGER" in sqlite.upper()


def test_transpile_setup_sql_across_all_catalog_fixtures():
    import json

    catalog_dir = Path(__file__).resolve().parents[2] / "populate_catalog"
    plan_files = sorted((catalog_dir / "study_plans").glob("*.json")) if (catalog_dir / "study_plans").is_dir() else []
    project_files = sorted((catalog_dir / "projects").glob("*.json")) if (catalog_dir / "projects").is_dir() else []
    if not plan_files and not project_files:
        # populate_catalog is gitignored in fresh clones; skip gracefully if absent
        return

    count = 0
    for file_path in plan_files:
        data = json.loads(file_path.read_text(encoding="utf-8"))
        for problem in data.get("problems", []):
            setup_sql = problem.get("setup_sql") or ""
            if setup_sql.strip():
                compiled = transpile_setup_sql(setup_sql, target_dialect="tsql")
                assert compiled.strip(), f"Empty transpilation for {problem['id']}"
                assert "CREATE TEMP TABLE" not in compiled.upper()
                count += 1
    for file_path in project_files:
        proj = json.loads(file_path.read_text(encoding="utf-8"))
        setup_sql = proj.get("setup_sql") or ""
        if setup_sql.strip():
            compiled = transpile_setup_sql(setup_sql, target_dialect="tsql")
            assert compiled.strip(), f"Empty transpilation for project {proj['id']}"
            assert "CREATE TEMP TABLE" not in compiled.upper()
            count += 1
    assert count > 0


def test_mask_connection_string_redacts_passwords():
    raw = "Server=localhost,1433;Database=again_sandbox;UID=sa;PWD=SuperSecret123!;Encrypt=yes;"
    masked = mask_connection_string(raw)
    assert "SuperSecret123!" not in masked
    assert "PWD=***;" in masked

    braced = "Server=localhost;User Id=sa;Password={P@ss;word!};TrustServerCertificate=yes"
    masked_braced = mask_connection_string(braced)
    assert "P@ss;word!" not in masked_braced
    assert "Password=***;" in masked_braced


def test_to_json_cell_converts_non_primitive_db_types():
    assert to_json_cell(Decimal("12.50")) == 12.5
    assert to_json_cell(date(2025, 1, 2)) == "2025-01-02"
    assert to_json_cell(datetime(2025, 1, 2, 8, 30, 0)) == "2025-01-02T08:30:00"
    assert to_json_cell(True) is True
    assert to_json_cell(None) is None


def test_mssql_connection_missing_string(monkeypatch):
    monkeypatch.delenv("MSSQL_CONNECTION_STRING", raising=False)
    status = check_mssql_connection(None)
    assert status["connected"] is False
    assert status["error"] is not None
    assert "connection string" in status["error"].lower()


def test_mssql_connection_success_and_error_masking():
    mock_conn = MagicMock()
    mock_cursor = MagicMock()
    mock_cursor.fetchone.return_value = (
        "Microsoft SQL Server 2022 (RTM) - 16.0.1000.6\nCopyright (C) Microsoft",
    )
    mock_conn.cursor.return_value = mock_cursor

    with patch("backend.runner.mssql.mssql_python.connect", return_value=mock_conn):
        res = check_mssql_connection("Server=localhost,1433;UID=sa;PWD=TopSecret!;")
        assert res["connected"] is True
        assert res["server_version"] == "Microsoft SQL Server 2022 (RTM) - 16.0.1000.6"
        assert res["error"] is None
        mock_conn.close.assert_called_once()

    with patch(
        "backend.runner.mssql.mssql_python.connect",
        side_effect=RuntimeError("Login failed for Server=localhost;PWD=TopSecret!;"),
    ):
        res = check_mssql_connection("Server=localhost;UID=sa;PWD=TopSecret!;")
        assert res["connected"] is False
        assert res["error"] is not None
        assert "TopSecret!" not in res["error"]
        assert "PWD=***" in res["error"]


def test_run_mssql_sandbox_missing_conn_string(monkeypatch):
    monkeypatch.delenv("MSSQL_CONNECTION_STRING", raising=False)
    res = run_mssql_sandbox("SELECT 1;", connection_string=None)
    assert res["passed"] is False
    assert res["status"] == "Runtime Error"
    assert res["error"] is not None
    assert "MSSQL connection string" in res["error"]


def test_run_mssql_sandbox_success_nextset_and_rollback():
    mock_conn = MagicMock()
    mock_cursor = MagicMock()

    # Simulate DML statement (no description) followed by SELECT result set via nextset()
    descriptions = [None, [("item_id",), ("order_date",), ("price",)]]
    desc_idx = {"i": 0}

    def get_description():
        return descriptions[desc_idx["i"]]

    def fake_nextset():
        if desc_idx["i"] + 1 < len(descriptions):
            desc_idx["i"] += 1
            return True
        return False

    type(mock_cursor).description = property(lambda self: get_description())
    mock_cursor.nextset.side_effect = fake_nextset
    mock_cursor.fetchall.return_value = [(105, date(2025, 1, 10), Decimal("19.50"))]
    mock_conn.cursor.return_value = mock_cursor

    setup_sql = "CREATE TEMP TABLE Items (item_id INT, is_active BOOLEAN);"
    expected_rows = [{"item_id": 105, "order_date": "2025-01-10", "price": 19.5}]

    with patch("backend.runner.mssql.mssql_python.connect", return_value=mock_conn):
        result = run_mssql_sandbox(
            user_sql="UPDATE Items SET is_active = 1; SELECT item_id, order_date, price FROM Items;",
            setup_sql=setup_sql,
            expected_rows=expected_rows,
            connection_string="Server=localhost,1433;Database=again_sandbox;UID=sa;PWD=Secret!;",
        )

    assert result["passed"] is True
    assert result["status"] == "Accepted"
    assert result["columns"] == ["item_id", "order_date", "price"]
    assert result["rows"] == [{"item_id": 105, "order_date": "2025-01-10", "price": 19.5}]
    mock_conn.rollback.assert_called_once()
    mock_cursor.close.assert_called_once()
    mock_conn.close.assert_called_once()


def test_run_mssql_sandbox_rollback_on_query_error():
    mock_conn = MagicMock()
    mock_cursor = MagicMock()

    def execute_side_effect(sql_text: str):
        if "BAD_SYNTAX" in sql_text:
            raise RuntimeError("Incorrect syntax near BAD_SYNTAX; PWD=HiddenPass;")

    mock_cursor.execute.side_effect = execute_side_effect
    mock_conn.cursor.return_value = mock_cursor

    with patch("backend.runner.mssql.mssql_python.connect", return_value=mock_conn):
        result = run_mssql_sandbox(
            user_sql="SELECT BAD_SYNTAX;",
            setup_sql="CREATE TEMP TABLE T (id INT);",
            expected_rows=[{"id": 1}],
            connection_string="Server=localhost;UID=sa;PWD=HiddenPass;",
        )

    assert result["passed"] is False
    assert result["status"] == "Runtime Error"
    assert result["error"] is not None
    assert "HiddenPass" not in result["error"]
    mock_conn.rollback.assert_called_once()
    mock_conn.close.assert_called_once()


def test_sql_run_request_schema_dialect_defaults_and_aliases():
    default_req = SqlRunRequest(problem_id="p1", user_sql="SELECT 1;")
    assert default_req.dialect == "postgresql"
    assert default_req.connection_string is None

    mssql_req = SqlRunRequest.model_validate(
        {
            "problemId": "p1",
            "userSql": "SELECT TOP 1 1;",
            "dialect": "mssql",
            "connectionString": "Server=localhost,1433;Database=again_sandbox;",
        }
    )
    assert mssql_req.dialect == "mssql"
    assert mssql_req.connection_string == "Server=localhost,1433;Database=again_sandbox;"


def test_mssql_test_endpoint_route():
    client = TestClient(app)
    with patch(
        "backend.routes.execute.check_mssql_connection",
        return_value={
            "connected": True,
            "server_version": "Microsoft SQL Server 2022",
            "error": None,
        },
    ):
        resp = client.post(
            "/api/run/mssql/test",
            json={"connection_string": "Server=localhost,1433;Database=again_sandbox;"},
        )
    assert resp.status_code == 200
    assert resp.json() == {
        "connected": True,
        "server_version": "Microsoft SQL Server 2022",
        "error": None,
    }
