from unittest.mock import MagicMock, patch
import pytest

from backend.runner.pipeline import (
    PipelineStepSpec,
    run_sql_pipeline,
    split_tsql_batches,
    validate_order_by,
    validate_sql_identifier,
)


def _sample_steps() -> list[PipelineStepSpec]:
    return [
        {
            "id": "step-1",
            "step_order": 1,
            "model_name": "stg_customers",
            "layer": "staging",
            "title": "Stage Customers",
            "validation_order_by": "customer_id ASC",
            "expected_rows": [
                {"customer_id": 1, "customer_name": "Alice"},
                {"customer_id": 2, "customer_name": "Bob"},
            ],
        },
        {
            "id": "step-2",
            "step_order": 2,
            "model_name": "stg_orders",
            "layer": "staging",
            "title": "Stage Orders",
            "validation_order_by": "order_id ASC",
            "expected_rows": [
                {"order_id": 10, "customer_id": 1, "amount": 100.0},
            ],
        },
        {
            "id": "step-3",
            "step_order": 3,
            "model_name": "fct_orders",
            "layer": "fact",
            "title": "Build Fact Orders",
            "validation_order_by": "order_id ASC",
            "expected_rows": [
                {"order_id": 10, "customer_name": "Alice", "amount": 100.0},
            ],
        },
    ]


def test_validate_sql_identifier_accepts_safe_and_rejects_unsafe():
    assert validate_sql_identifier("stg_customers") == "stg_customers"
    assert validate_sql_identifier("fct_sales_2025") == "fct_sales_2025"

    for bad in ["", "stg; DROP TABLE users", "dbo.stg_customers", "123_table", "a b"]:
        with pytest.raises(ValueError):
            validate_sql_identifier(bad)


def test_validate_order_by_accepts_safe_and_rejects_unsafe():
    assert validate_order_by(None) is None
    assert validate_order_by("customer_id") == "customer_id"
    assert validate_order_by("order_date desc, order_id asc") == "order_date DESC, order_id ASC"

    for bad in ["customer_id; DROP TABLE x", "1 ASC", "customer_id ASC; --"]:
        with pytest.raises(ValueError):
            validate_order_by(bad)


def test_split_tsql_batches_handles_go_strings_and_comments():
    script = """
    CREATE TABLE stg_customers (id INT, note VARCHAR(50));
    GO
    -- GO inside a line comment should not split
    /*
    GO
    inside block comment should not split
    */
    INSERT INTO stg_customers VALUES (1, 'line1
GO
line2');
    go -- trailing comment on GO line
    INSERT INTO stg_customers VALUES (2, 'ok');
    """
    batches = split_tsql_batches(script)
    assert len(batches) == 3
    assert "CREATE TABLE stg_customers" in batches[0]
    assert "'line1\nGO\nline2'" in batches[1]
    assert "VALUES (2, 'ok')" in batches[2]


def test_postgres_pipeline_happy_path_and_rollback():
    steps = _sample_steps()
    mock_conn = MagicMock()
    mock_cur = MagicMock()
    mock_conn.cursor.return_value = mock_cur

    select_responses = [
        (
            [("customer_id",), ("customer_name",)],
            [{"customer_id": 1, "customer_name": "Alice"}, {"customer_id": 2, "customer_name": "Bob"}],
        ),
        (
            [("order_id",), ("customer_id",), ("amount",)],
            [{"order_id": 10, "customer_id": 1, "amount": 100.0}],
        ),
        (
            [("order_id",), ("customer_name",), ("amount",)],
            [{"order_id": 10, "customer_name": "Alice", "amount": 100.0}],
        ),
    ]
    select_idx = {"i": 0}
    state = {"desc": None, "rows": []}

    def fake_execute(sql_text: str):
        if sql_text.startswith("SELECT * FROM "):
            desc, rows = select_responses[select_idx["i"]]
            select_idx["i"] += 1
            state["desc"] = desc
            state["rows"] = rows
        else:
            state["desc"] = None
            state["rows"] = []

    mock_cur.execute.side_effect = fake_execute
    type(mock_cur).description = property(lambda self: state["desc"])
    mock_cur.fetchall.side_effect = lambda: state["rows"]

    with patch("backend.runner.postgres.psycopg2.connect", return_value=mock_conn):
        res = run_sql_pipeline(
            steps=steps,
            step_sqls={
                "step-1": "CREATE TABLE stg_customers AS SELECT 1;",
                "step-2": "CREATE TABLE stg_orders AS SELECT 10;",
                "step-3": "CREATE TABLE fct_orders AS SELECT 10;",
            },
            setup_sql="CREATE TABLE raw_customers (id INT);",
            dialect="postgresql",
        )

    assert res["passed"] is True
    assert res["status"] == "Accepted"
    assert res["passed_steps"] == 3
    assert res["executed_steps"] == 3
    assert res["total_steps"] == 3
    mock_conn.rollback.assert_called_once()
    mock_conn.close.assert_called_once()


def test_postgres_pipeline_upstream_runtime_error_blocks_downstream():
    steps = _sample_steps()
    mock_conn = MagicMock()
    mock_cur = MagicMock()
    mock_conn.cursor.return_value = mock_cur

    def fake_execute(sql_text: str):
        if "BAD_SYNTAX" in sql_text:
            raise RuntimeError("syntax error near BAD_SYNTAX")

    mock_cur.execute.side_effect = fake_execute

    with patch("backend.runner.postgres.psycopg2.connect", return_value=mock_conn):
        res = run_sql_pipeline(
            steps=steps,
            step_sqls={
                "step-1": "CREATE TABLE stg_customers BAD_SYNTAX;",
                "step-2": "CREATE TABLE stg_orders AS SELECT 1;",
                "step-3": "CREATE TABLE fct_orders AS SELECT 1;",
            },
            setup_sql="CREATE TABLE raw_customers (id INT);",
            dialect="postgresql",
        )

    assert res["passed"] is False
    assert res["status"] == "Runtime Error"
    assert res["steps"][0]["status"] == "Runtime Error"
    assert res["steps"][1]["status"] == "Blocked (Upstream Error)"
    assert res["steps"][2]["status"] == "Blocked (Upstream Error)"
    mock_conn.rollback.assert_called_once()


def test_postgres_pipeline_missing_target_table_message():
    steps = _sample_steps()
    mock_conn = MagicMock()
    mock_cur = MagicMock()
    mock_conn.cursor.return_value = mock_cur

    class FakeUndefinedTable(Exception):
        pgcode = "42P01"

    def fake_execute(sql_text: str):
        if sql_text.startswith("SELECT * FROM stg_customers"):
            raise FakeUndefinedTable('relation "stg_customers" does not exist')

    mock_cur.execute.side_effect = fake_execute

    with patch("backend.runner.postgres.psycopg2.connect", return_value=mock_conn):
        res = run_sql_pipeline(
            steps=steps,
            step_sqls={"step-1": "SELECT 1;", "step-2": "", "step-3": ""},
            setup_sql="",
            dialect="postgresql",
            up_to_step_order=1,
        )

    assert res["passed"] is False
    assert res["steps"][0]["status"] == "Runtime Error"
    assert (
        res["steps"][0]["error"]
        == "Target table or view 'stg_customers' was not created by Step 1."
    )
    assert res["steps"][1]["status"] == "Skipped"
    assert res["steps"][2]["status"] == "Skipped"
    mock_conn.rollback.assert_called_once()


def test_pipeline_up_to_step_order_executes_prefix_only():
    steps = _sample_steps()
    mock_conn = MagicMock()
    mock_cur = MagicMock()
    mock_conn.cursor.return_value = mock_cur

    select_responses = [
        (
            [("customer_id",), ("customer_name",)],
            [{"customer_id": 1, "customer_name": "Alice"}, {"customer_id": 2, "customer_name": "Bob"}],
        ),
        (
            [("order_id",), ("customer_id",), ("amount",)],
            [{"order_id": 10, "customer_id": 1, "amount": 100.0}],
        ),
    ]
    idx = {"i": 0}
    state = {"desc": None, "rows": []}

    def fake_execute(sql_text: str):
        if sql_text.startswith("SELECT * FROM "):
            desc, rows = select_responses[idx["i"]]
            idx["i"] += 1
            state["desc"] = desc
            state["rows"] = rows
        else:
            state["desc"] = None
            state["rows"] = []

    mock_cur.execute.side_effect = fake_execute
    type(mock_cur).description = property(lambda self: state["desc"])
    mock_cur.fetchall.side_effect = lambda: state["rows"]

    with patch("backend.runner.postgres.psycopg2.connect", return_value=mock_conn):
        res = run_sql_pipeline(
            steps=steps,
            step_sqls={
                "step-1": "CREATE TABLE stg_customers AS SELECT 1;",
                "step-2": "CREATE TABLE stg_orders AS SELECT 10;",
                "step-3": "",  # Intentionally empty because up_to_step_order=2
            },
            setup_sql="",
            dialect="postgresql",
            up_to_step_order=2,
        )

    assert res["passed"] is True
    assert res["status"] == "Accepted"
    assert res["executed_steps"] == 2
    assert res["passed_steps"] == 2
    assert res["steps"][0]["status"] == "Accepted"
    assert res["steps"][1]["status"] == "Accepted"
    assert res["steps"][2]["status"] == "Skipped"


def test_mssql_pipeline_happy_path_with_go_batches_and_rollback():
    steps = _sample_steps()[:1]
    mock_conn = MagicMock()
    mock_cur = MagicMock()
    mock_conn.cursor.return_value = mock_cur
    mock_cur.nextset.return_value = False

    state = {"desc": None, "rows": []}
    executed_sql: list[str] = []

    def fake_execute(sql_text: str):
        executed_sql.append(sql_text)
        if sql_text.startswith("SELECT * FROM stg_customers"):
            state["desc"] = [("customer_id",), ("customer_name",)]
            state["rows"] = [(1, "Alice"), (2, "Bob")]
        else:
            state["desc"] = None
            state["rows"] = []

    mock_cur.execute.side_effect = fake_execute
    type(mock_cur).description = property(lambda self: state["desc"])
    mock_cur.fetchall.side_effect = lambda: state["rows"]

    with patch("backend.runner.mssql.mssql_python.connect", return_value=mock_conn):
        res = run_sql_pipeline(
            steps=steps,
            step_sqls={
                "step-1": (
                    "CREATE TABLE stg_customers (customer_id INT, customer_name VARCHAR(50));\n"
                    "GO\n"
                    "INSERT INTO stg_customers VALUES (1, 'Alice'), (2, 'Bob');"
                )
            },
            setup_sql="CREATE TABLE raw_customers (id INT, is_active BOOLEAN);",
            dialect="mssql",
            connection_string="Server=localhost,1433;Database=again_sandbox;UID=sa;PWD=Secret!;",
        )

    assert res["passed"] is True
    assert res["status"] == "Accepted"
    # Setup transpiled BOOLEAN -> BIT and user GO split into 2 batches
    assert any("BIT" in s.upper() for s in executed_sql)
    assert any(s.startswith("CREATE TABLE stg_customers") for s in executed_sql)
    assert any(s.startswith("INSERT INTO stg_customers") for s in executed_sql)
    mock_conn.rollback.assert_called_once()
    mock_conn.close.assert_called_once()


def test_projects_db_queries_and_additive_populator_roundtrip():
    import sqlalchemy as sa
    from sqlalchemy.orm import sessionmaker
    from backend.db.database import Base
    from backend.db.queries.projects import (
        delete_project_submission,
        get_project_detail,
        list_project_submissions,
        list_projects,
        record_project_submission,
    )
    from backend.populate_catalog.populator import add_project, load_project_files
    from backend.runner.sql_utils import transpile_setup_sql

    projects = load_project_files()
    if not projects:
        return
    eng = sa.create_engine("sqlite:///:memory:", future=True)
    Base.metadata.create_all(bind=eng)
    Session = sessionmaker(bind=eng)

    with Session() as db:
        proj_data = next(p for p in projects if p["id"] == "ecommerce-sales-star-schema")
        # Verify setup_sql transpiles cleanly to T-SQL
        tsql = transpile_setup_sql(proj_data["setup_sql"], target_dialect="tsql")
        assert "CREATE TABLE raw_customers" in tsql
        assert "CREATE TABLE raw_orders" in tsql

        # Additive insert succeeds once, skips on repeat
        assert add_project(proj_data, db) is True
        assert add_project(proj_data, db) is False
        db.commit()

        catalog = list_projects(db)
        assert len(catalog) == 1
        assert catalog[0]["id"] == "ecommerce-sales-star-schema"
        assert catalog[0]["total_steps"] == 5
        assert catalog[0]["solved"] is False

        detail = get_project_detail(db, "ecommerce-sales-star-schema")
        assert detail is not None
        assert len(detail["steps"]) == 5
        assert len(detail["source_tables"]) == 2
        assert [s["model_name"] for s in detail["steps"]] == [
            "stg_customers",
            "stg_orders",
            "int_completed_orders",
            "dim_customers",
            "fct_orders",
        ]

        sub_id = record_project_submission(
            db=db,
            project_id="ecommerce-sales-star-schema",
            language="PostgreSQL",
            status="Accepted",
            passed_steps=5,
            total_steps=5,
            runtime_ms=25,
            submitted_steps={s["id"]: s["canonical_sql"] for s in detail["steps"]},
        )
        db.commit()

        catalog_after = list_projects(db)
        assert catalog_after[0]["solved"] is True
        assert catalog_after[0]["submission_count"] == 1

        subs = list_project_submissions(db, "ecommerce-sales-star-schema")
        assert len(subs) == 1
        assert subs[0]["id"] == sub_id

        assert delete_project_submission(db, sub_id) is True
        db.commit()
        assert list_project_submissions(db, "ecommerce-sales-star-schema") == []


def test_flagship_ecommerce_canonical_sql_produces_exact_expected_rows():
    import sqlite3
    from backend.populate_catalog.populator import load_project_files
    from backend.runner.sql_utils import evaluate_sql_rows

    projects = load_project_files()
    if not projects:
        return
    project = next(p for p in projects if p["id"] == "ecommerce-sales-star-schema")
    conn = sqlite3.connect(":memory:")
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.executescript(project["setup_sql"])

    for step in project["steps"]:
        # SQLite CAST('2024-01-10' AS DATE) truncates to numeric 2024 in SQLite affinity,
        # whereas PostgreSQL and T-SQL preserve ISO DATE strings; replace CAST(... AS DATE) for SQLite check
        sqlite_sql = step["canonical_sql"].replace("CAST(signup_date AS DATE)", "signup_date").replace(
            "CAST(order_date AS DATE)", "order_date"
        )
        conn.executescript(sqlite_sql)
        cur = conn.execute(
            f"SELECT * FROM {step['model_name']} ORDER BY {step['validation_order_by']}"
        )
        cols = [d[0] for d in cur.description]
        assert cols == step["expected_output"]["columns"]
        rows = [dict(zip(cols, row)) for row in cur.fetchall()]
        passed, status, diff = evaluate_sql_rows(rows, step["expected_output"]["rows"])
        assert passed is True, f"{step['model_name']} failed: {status} ({diff}) got={rows}"
    conn.close()


def test_projects_api_routes_roundtrip():
    import sqlalchemy as sa
    from sqlalchemy.orm import sessionmaker

    from backend.db.database import Base
    from backend.populate_catalog.populator import add_project, load_project_files
    from backend.routes.projects import (
        execute_pipeline,
        get_project,
        get_project_submissions_list,
        get_projects_catalog,
        remove_project_submission,
    )
    from backend.schemas.projects import (
        PipelineRunRequest,
        ProjectDetailResponse,
        ProjectSummary,
    )

    projects = load_project_files()
    if not projects:
        return
    target_project = next(p for p in projects if p["id"] == "ecommerce-sales-star-schema")

    eng = sa.create_engine("sqlite:///:memory:", future=True)
    Base.metadata.create_all(bind=eng)
    Session = sessionmaker(bind=eng)

    with Session() as db:
        add_project(target_project, db)
        db.commit()

        raw_catalog = get_projects_catalog(db=db)
        items = [ProjectSummary.model_validate(item) for item in raw_catalog]
        assert len(items) == 1
        assert items[0].id == "ecommerce-sales-star-schema"
        assert items[0].total_steps == 5

        raw_detail = get_project("ecommerce-sales-star-schema", db=db)
        detail = ProjectDetailResponse.model_validate(raw_detail)
        assert len(detail.steps) == 5
        # Ensure canonical_sql is not exposed by public response schema
        assert "canonical_sql" not in detail.steps[0].model_dump()

        fake_run = {
            "passed": True,
            "status": "Accepted",
            "passed_steps": 5,
            "total_steps": 5,
            "executed_steps": 5,
            "runtime_ms": 18,
            "dialect": "postgresql",
            "steps": [
                {
                    "step_id": s.id,
                    "step_order": s.step_order,
                    "model_name": s.model_name,
                    "layer": s.layer,
                    "title": s.title,
                    "passed": True,
                    "status": "Accepted",
                    "runtime_ms": 4,
                    "columns": s.expected_output.columns,
                    "rows": s.expected_output.rows,
                    "expected_rows": s.expected_output.rows,
                    "diff": None,
                    "error": None,
                }
                for s in detail.steps
            ],
            "error": None,
        }

        payload = PipelineRunRequest.model_validate(
            {
                "projectId": "ecommerce-sales-star-schema",
                "steps": {s.id: "SELECT 1;" for s in detail.steps},
                "isSubmission": True,
                "dialect": "postgresql",
            }
        )

        with patch("backend.routes.projects.run_sql_pipeline", return_value=fake_run):
            run_data = execute_pipeline(payload=payload, db=db)
        assert run_data.passed is True
        assert run_data.submission_id is not None

        subs = get_project_submissions_list("ecommerce-sales-star-schema", db=db)
        assert len(subs) == 1
        assert subs[0]["id"] == run_data.submission_id

        del_res = remove_project_submission(subs[0]["id"], db=db)
        assert del_res == {"status": "ok"}
        assert get_project_submissions_list("ecommerce-sales-star-schema", db=db) == []


def test_custom_sql_engine_protocol_extensibility():
    """Proves a brand-new 3rd SQL engine conforms to SqlEngine and runs both query and pipeline sandboxes."""
    import sqlite3
    from backend.runner.sql_engine import has_executable_sql
    from backend.runner.sql_utils import execute_sql_query, to_json_cell

    class FakeSqliteEngine:
        dialect = "sqlite"
        submission_label = "SQLite"
        pipeline_label = "SQLite"
        supports_canonical_fallback = True

        def connect(self, connection_string=None):
            return sqlite3.connect(":memory:")

        def open_cursor(self, conn):
            return conn.cursor()

        def init_session(self, cur):
            cur.execute("PRAGMA foreign_keys = ON;")

        def compile_setup_sql(self, setup_sql):
            return setup_sql

        def execute_script(self, cur, sql):
            cur.executescript(sql)

        def execute_query_and_fetch(self, cur, sql):
            cur.execute(sql)
            if not cur.description:
                return [], []
            cols = [d[0] for d in cur.description]
            rows = [{col: to_json_cell(val) for col, val in zip(cols, r)} for r in cur.fetchall()]
            return cols, rows

        def has_executable_sql(self, sql):
            return has_executable_sql(sql)

        def is_missing_object_error(self, exc):
            return "no such table" in str(exc).lower()

        def format_error(self, exc):
            return str(exc).strip()

    engine = FakeSqliteEngine()

    # 1. Single query sandbox via execute_sql_query
    q_res = execute_sql_query(
        engine=engine,
        user_sql="SELECT id, name FROM items ORDER BY id;",
        setup_sql="CREATE TABLE items (id INT, name TEXT); INSERT INTO items VALUES (1, 'A'), (2, 'B');",
        expected_rows=[{"id": 1, "name": "A"}, {"id": 2, "name": "B"}],
    )
    assert q_res["passed"] is True
    assert q_res["status"] == "Accepted"

    # 2. Multi-step pipeline via run_sql_pipeline with injected engine
    steps: list[PipelineStepSpec] = [
        {
            "id": "s1",
            "step_order": 1,
            "model_name": "stg_items",
            "layer": "staging",
            "title": "Stage Items",
            "validation_order_by": "id ASC",
            "expected_rows": [{"id": 1, "name": "A"}],
        }
    ]
    p_res = run_sql_pipeline(
        steps=steps,
        step_sqls={"s1": "CREATE TABLE stg_items AS SELECT id, name FROM items WHERE id = 1;"},
        setup_sql="CREATE TABLE items (id INT, name TEXT); INSERT INTO items VALUES (1, 'A'), (2, 'B');",
        engine=engine,
    )
    assert p_res["passed"] is True
    assert p_res["status"] == "Accepted"
    assert p_res["dialect"] == "sqlite"
