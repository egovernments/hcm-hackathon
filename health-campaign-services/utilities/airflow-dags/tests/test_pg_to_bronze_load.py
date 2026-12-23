"""pg_to_bronze end to end against a fake ClickHouse: which Postgres rows each kind of run reads, what it
records in analytics.pg_load_state, and when it hands a window to silver."""
import pytest
from hcm_analytics_fakes import FakeClickHouse, load_dag_module

CUTOFF_MS = 1_797_897_600_000        # pg_reload_from default, 2026-12-22T00:00:00Z
WINDOW = "2026-12-23 10:00:00.000"


def where(statement):
    """The WHERE part of an INSERT (its column list names lastmodifiedtime too)."""
    return statement.split("\nWHERE ", 1)[1]


def run(monkeypatch, client, **variables):
    pgb = load_dag_module(monkeypatch, "pg_to_bronze", variables, client)
    return pgb, pgb.load_bronze(WINDOW)


def test_first_load_reads_every_table_in_full_within_its_scope(monkeypatch):
    client = FakeClickHouse()
    pgb, summary = run(monkeypatch, client)
    assert {v["mode"] for v in summary.values()} == {"full"}
    assert client.loads_of("project")[0].endswith("WHERE 1 = 1")
    assert client.loads_of("project_task")[0].endswith("WHERE `projectid` IN ('p1', 'p2', 'p3')")
    assert not any("lastmodifiedtime" in where(c) for c in client.commands if "\nWHERE " in c)   # no cut-off on a first load
    assert "schema = 'public', table = 'boundary_relationship'" in client.loads_of("boundary_relationship")[0]
    saved = {(row[0], row[1]) for _, rows in client.inserts for row in rows}
    assert ("kb", "project_task") in saved and ("public", "message") in saved


def test_reload_after_data_loss_reads_activity_only_from_the_cut_off(monkeypatch):
    client = FakeClickHouse(saved=[("__reload__", "from_ms", CUTOFF_MS, 0, 0)])
    run(monkeypatch, client)
    assert client.loads_of("project_task")[0].endswith(f"AND `lastmodifiedtime` >= {CUTOFF_MS}")
    assert client.loads_of("stock")[0].endswith(f"AND `lastmodifiedtime` >= {CUTOFF_MS}")
    for reference_table in ("project_staff", "facility", "product"):          # always loaded whole
        assert not any("lastmodifiedtime" in where(c) for c in client.loads_of(reference_table)), reference_table


def _later_run(monkeypatch, changed, **variables):
    counts = (1, 1, 1) if changed else (5, 5, 5)
    client = FakeClickHouse(bronze_rows=10)
    pgb = load_dag_module(monkeypatch, "pg_to_bronze", variables, client)
    client.saved = [(s, pgb.PG_TABLE.get(t, t), *counts) for t, _, _ in pgb.PLAN for s in ("kb", "public")]
    summary = pgb.load_bronze(WINDOW)
    return client, summary


def test_a_changed_table_is_read_from_the_newest_bronze_row_minus_the_overlap(monkeypatch):
    client, summary = _later_run(monkeypatch, changed=True, pg_overlap_minutes=10)
    watermark = 1_800_000_000_000 - 10 * 60_000
    project = client.loads_of("project")
    assert project[0].endswith(f"WHERE (1 = 1) AND `lastmodifiedtime` > {watermark}")
    assert project[1].endswith("WHERE toString(`id`) NOT IN (SELECT toString(b_id) FROM analytics.stg_project)")
    task_loads = client.loads_of("project_task")
    assert task_loads[0].endswith(f"AND `lastmodifiedtime` >= {CUTOFF_MS}")     # children of new projects
    assert task_loads[1].endswith(f"AND `lastmodifiedtime` > {watermark}")      # changes of known projects
    assert f"WHERE `lastmodifiedtime` > {watermark} AND toString(`taskid`) IN" in client.loads_of("task_resource")[1]
    assert summary["project_task"] == {**summary["project_task"], "mode": "incr", "changed": True}


def test_an_unchanged_table_is_not_read_again(monkeypatch):
    client, summary = _later_run(monkeypatch, changed=False)
    assert client.loads_of("facility") == []
    assert len(client.loads_of("project")) == 1                 # only the "projects not in bronze yet" check
    project_ids = [q for q in client.queries if "SELECT DISTINCT toString(b_id) AS v FROM analytics.stg_project WHERE" in q]
    assert project_ids and all("_ingested_at >=" in q for q in project_ids)   # only projects new in this run
    assert client.inserts == []                                 # nothing changed, nothing recorded
    assert summary["facility"]["changed"] is False


def test_a_table_postgres_does_not_have_is_skipped(monkeypatch):
    client = FakeClickHouse(missing_tables={"hf_referral"})
    _, summary = run(monkeypatch, client)
    assert "hf_referral" not in summary
    assert "referral" in summary and "stock" in summary


def test_boundary_levels_are_rebuilt_on_every_run(monkeypatch):
    client = FakeClickHouse()
    run(monkeypatch, client)
    assert "TRUNCATE TABLE analytics.lkp_boundary_levels" in client.commands
    assert client.commands[-1].lstrip().startswith("INSERT INTO analytics.lkp_boundary_levels")


@pytest.mark.parametrize("newest, mark, expected", [(200, 100, True), (100, 100, False), (0, 0, False)])
def test_silver_runs_only_when_bronze_has_rows_newer_than_the_last_window(monkeypatch, newest, mark, expected):
    client = FakeClickHouse(newest_ms=newest, silver_mark_ms=mark)
    pgb = load_dag_module(monkeypatch, "pg_to_bronze", {}, client)
    assert pgb.anything_loaded({"project": {"rows_inserted": 0}}) is expected


def test_silver_window_starts_where_the_last_one_ended_and_is_saved(monkeypatch):
    client = FakeClickHouse(silver_mark_ms=CUTOFF_MS)
    pgb = load_dag_module(monkeypatch, "pg_to_bronze", {}, client)
    window = pgb.silver_window("2026-12-23 10:00:01.000")
    assert window == {"start_time": "2026-12-22T00:00:00Z", "end_time": "2026-12-23T10:00:01Z"}
    ((table, rows),) = client.inserts
    assert table == "analytics.pg_load_state" and rows[0][:3] == ["__silver__", "window_end_ms", 1_798_020_001_000]


def test_empty_clickhouse_gets_the_ddl_in_file_order_and_the_cut_off(monkeypatch, tmp_path):
    (tmp_path / "10_b.sql").write_text("CREATE TABLE b (x UInt8);\nCREATE TABLE c (x UInt8);", encoding="utf-8")
    (tmp_path / "04_a.sql").write_text("-- bronze\nCREATE TABLE a (x UInt8);", encoding="utf-8")
    (tmp_path / "notes.txt").write_text("not sql", encoding="utf-8")
    client = FakeClickHouse(schema_exists=0)
    pgb = load_dag_module(monkeypatch, "pg_to_bronze", {}, client)
    monkeypatch.setattr(pgb, "DDL_DIR", str(tmp_path))
    monkeypatch.setattr(pgb, "_admin_client", lambda database: client)
    assert pgb.ensure_schema() is True
    assert client.commands == ["CREATE DATABASE IF NOT EXISTS analytics", "CREATE TABLE a (x UInt8)",
                               "CREATE TABLE b (x UInt8)", "CREATE TABLE c (x UInt8)"]
    assert client.inserts == [("analytics.pg_load_state", [["__reload__", "from_ms", CUTOFF_MS, 0, 0]])]


def test_existing_schema_is_left_alone(monkeypatch):
    client = FakeClickHouse(schema_exists=1)
    pgb = load_dag_module(monkeypatch, "pg_to_bronze", {}, client)
    monkeypatch.setattr(pgb, "_admin_client", lambda database: client)
    assert pgb.ensure_schema() is False
    assert client.commands == [] and client.inserts == []
