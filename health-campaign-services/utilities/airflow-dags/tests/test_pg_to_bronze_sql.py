"""pg_to_bronze's SQL building blocks: splitting DDL files, quoting values, and the INSERT ... SELECT FROM
postgresql(...) statements one load plan entry produces. No ClickHouse or Airflow needed."""
import pytest
from hcm_analytics_fakes import FakeClickHouse, load_dag_module


@pytest.fixture
def pgb(monkeypatch):
    return load_dag_module(monkeypatch, "pg_to_bronze")


def test_split_sql_keeps_semicolons_inside_quotes_and_drops_comments(pgb):
    text = """
    -- header comment; with a semicolon
    CREATE TABLE a (s String DEFAULT 'x;y');
    /* block; comment */ INSERT INTO a VALUES ('it\\'s; fine');
    SELECT `odd;name` FROM a;
    -- only a comment;
    """
    assert pgb._split_sql(text) == [
        "CREATE TABLE a (s String DEFAULT 'x;y')",
        "INSERT INTO a VALUES ('it\\'s; fine')",
        "SELECT `odd;name` FROM a",
    ]


def test_split_sql_keeps_a_last_statement_without_semicolon(pgb):
    assert pgb._split_sql("SELECT 1; SELECT 2") == ["SELECT 1", "SELECT 2"]


def test_literals_escape_quotes_and_backslashes(pgb):
    assert pgb._lit("O'Brien\\x") == "'O\\'Brien\\\\x'"
    assert pgb._in_list("projectid", ["a", "b'c"]) == "`projectid` IN ('a', 'b\\'c')"


def test_cutoff_comes_from_the_pg_reload_from_variable(monkeypatch):
    pgb = load_dag_module(monkeypatch, "pg_to_bronze", {"pg_reload_from": "2026-12-22T00:00:00Z"})
    assert pgb._cutoff_ms() == 1_797_897_600_000


def test_settings_reject_a_schema_name_that_is_not_an_identifier(monkeypatch):
    pgb = load_dag_module(monkeypatch, "pg_to_bronze", {"pg_source_schema": "kb; DROP TABLE x"})
    with pytest.raises(ValueError, match="pg_source_schema"):
        pgb._settings()


def _table_load(pgb, client, pg_cols=None):
    cols = set(pg_cols or ["id", "projectid", "lastmodifiedtime"])
    return pgb._TableLoad(client, client, "project_task", "kb", "project_task", cols, "2026-12-23 10:00:00.000")


def test_insert_reads_postgres_through_the_named_collection_and_fills_absent_columns_with_null(pgb):
    client = FakeClickHouse()
    load = _table_load(pgb, client, ["id", "projectid"])
    load.run("1 = 1")
    (sql,) = client.commands
    assert sql.startswith("INSERT INTO analytics.stg_project_task (event_id, b_id, b_tenantid,")
    assert "FROM postgresql(pg_hcm, schema = 'kb', table = 'project_task')" in sql
    assert "toString(generateUUIDv4())" in sql                       # every copied row gets a new event id
    assert "NULL /* tenantid absent */" in sql
    assert sql.endswith("WHERE 1 = 1")
    assert load.statements == 1


def test_parent_ids_are_sent_in_batches(pgb):
    client = FakeClickHouse(parent_ids=["p1", "p2", "p3", "p4", "p5"])
    load = _table_load(pgb, client)
    load.by_parent_ids("projectid", [("project", "id")], batch=2, only_new=False, extra=None)
    wheres = [c.split("WHERE ", 1)[1] for c in client.commands]
    assert wheres == ["`projectid` IN ('p1', 'p2')", "`projectid` IN ('p3', 'p4')", "`projectid` IN ('p5')"]


def test_only_new_parents_and_an_extra_condition(pgb):
    client = FakeClickHouse(parent_ids=["p1"])
    load = _table_load(pgb, client)
    load.by_parent_ids("projectid", [("project", "id")], batch=10, only_new=True, extra="`lastmodifiedtime` >= 5")
    (id_query,) = client.queries
    assert "_ingested_at >= toDateTime64('2026-12-23 10:00:00.000', 3)" in id_query
    assert client.commands[0].endswith("WHERE `projectid` IN ('p1') AND `lastmodifiedtime` >= 5")


def test_scan_filters_by_watermark_in_postgres_and_by_parent_in_clickhouse(pgb):
    client = FakeClickHouse()
    load = _table_load(pgb, client)
    load.by_scan("taskid", [("project_task", "id")], "`lastmodifiedtime` > 7")
    assert client.commands[0].endswith(
        "WHERE `lastmodifiedtime` > 7 AND toString(`taskid`) IN "
        "(SELECT toString(b_id) FROM analytics.stg_project_task)")


@pytest.mark.parametrize("all_parents, recent_filter", [(False, True), (True, False)])
def test_missing_refs_asks_only_for_values_bronze_lacks(pgb, all_parents, recent_filter):
    client = FakeClickHouse(parent_ids=["c1", "c2"])
    load = _table_load(pgb, client)
    load.missing_refs("clientreferenceid", [("referral", "projectbeneficiaryclientreferenceid")], 50, all_parents)
    (id_query,) = client.queries
    assert "NOT IN (SELECT b_clientreferenceid FROM analytics.stg_project_task)" in id_query
    assert ("_ingested_at >=" in id_query) is recent_filter
    assert client.commands[0].endswith("WHERE `clientreferenceid` IN ('c1', 'c2')")
