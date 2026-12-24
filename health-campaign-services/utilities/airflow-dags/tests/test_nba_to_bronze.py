"""nba_to_bronze: Postgres types map to ClickHouse types, values are converted, and each table is loaded into a
side table and swapped in (or rebuilt when its columns changed)."""
import uuid

import pytest
from hcm_analytics_fakes import load_dag_module


@pytest.fixture
def nb(monkeypatch):
    return load_dag_module(monkeypatch, "nba_to_bronze")


def test_recommendation_decision_and_run_by_default(nb):
    assert nb.TABLES == ["recommendation", "decision", "run"]


def test_tables_setting(monkeypatch):
    monkeypatch.setenv("NBA_TABLES", "recommendation, action_list,")
    assert load_dag_module(monkeypatch, "nba_to_bronze").TABLES == ["recommendation", "action_list"]


def test_types(nb):
    assert nb.ch_type("text", False) == "String"
    assert nb.ch_type("int4", True) == "Nullable(Int32)"
    assert nb.ch_type("timestamptz", False) == "DateTime64(6, 'UTC')"
    assert nb.ch_type("_text", True) == "Array(String)"  # arrays are never Nullable
    assert nb.ch_type("uuid", False) == "String"
    assert nb.ch_type("something_new", False) == "String"


def test_create_sql_orders_by_the_non_null_primary_key(nb):
    cols = [{"name": "id", "udt": "uuid", "nullable": False}, {"name": "note", "udt": "text", "nullable": True}]
    sql = nb.create_sql("stg_nba_x", cols, ["id"])
    assert "`id` String" in sql and "`note` Nullable(String)" in sql
    assert sql.endswith("ORDER BY (`id`)")
    assert nb.create_sql("stg_nba_v", cols, []).endswith("ORDER BY tuple()")


def test_convert(nb):
    u = uuid.uuid4()
    assert nb.convert(u, "uuid") == str(u)
    assert nb.convert({"a": [1, "é"]}, "jsonb") == '{"a": [1, "é"]}'
    assert nb.convert(None, "_text") == []
    assert nb.convert([u], "_uuid") == [str(u)]
    assert nb.convert(None, "int4") is None


def test_pg_settings(nb):
    assert nb.pg_connect_args({"INSIGHTS_DATABASE_URL": "postgresql://x"}) == {"conninfo": "postgresql://x"}
    args = nb.pg_connect_args({"INSIGHTS_DB_HOST": "h", "INSIGHTS_DB_NAME": "d", "INSIGHTS_DB_USER": "u",
                               "INSIGHTS_DB_PASSWORD": "p"})
    assert args == {"host": "h", "dbname": "d", "user": "u", "password": "p", "port": "5432"}
    with pytest.raises(RuntimeError, match="INSIGHTS_DB_HOST"):
        nb.pg_connect_args({})


class FakeCursor:
    def __init__(self, pg, named):
        self.pg, self.named, self.rows = pg, named, []

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def execute(self, sql, params=None):
        if "information_schema.columns" in sql:
            self.rows = [(c, u, n) for c, u, n in self.pg.columns]
        elif "indisprimary" in sql:
            self.rows = [("id",)]
        else:
            self.rows = list(self.pg.data)

    def fetchall(self):
        return self.rows

    def fetchmany(self, n):
        out, self.rows = self.rows[:n], self.rows[n:]
        return out


class FakePg:
    def __init__(self, columns, data):
        self.columns, self.data = columns, data

    def cursor(self, name=None):
        return FakeCursor(self, name)


class FakeClient:
    def __init__(self, existing_columns):
        self.existing, self.commands, self.inserted = existing_columns, [], []

    def command(self, sql):
        self.commands.append(sql)

    def insert(self, table, rows, column_names):
        self.inserted.append((table, rows, column_names))

    def query(self, sql):
        return type("R", (), {"result_rows": [[self.existing]]})()


COLUMNS = [("id", "uuid", False), ("names", "_text", False), ("n", "int4", True)]


def test_copy_swaps_in_the_loaded_table(nb, monkeypatch):
    monkeypatch.setattr(nb, "BATCH", 1)
    u = uuid.uuid4()
    client = FakeClient(["id", "names", "n"])
    n = nb.copy_object(FakePg(COLUMNS, [(u, None, 3), (u, ["a"], None)]), client, "recommendation", "r")
    assert n == 2
    assert [t for t, *_ in client.inserted] == ["stg_nba_recommendation__load"] * 2
    assert client.inserted[0][1] == [[str(u), [], 3]]
    assert client.commands[0] == "DROP TABLE IF EXISTS stg_nba_recommendation__load"
    assert client.commands[1].startswith("CREATE TABLE stg_nba_recommendation__load")
    assert "EXCHANGE TABLES stg_nba_recommendation__load AND stg_nba_recommendation" in client.commands
    assert client.commands[-1] == "DROP TABLE stg_nba_recommendation__load"


def test_copy_rebuilds_when_columns_changed(nb):
    client = FakeClient(["id", "names"])  # Postgres has a new column n
    nb.copy_object(FakePg(COLUMNS, []), client, "recommendation", "r")
    assert client.commands[-2:] == ["DROP TABLE IF EXISTS stg_nba_recommendation",
                                    "RENAME TABLE stg_nba_recommendation__load TO stg_nba_recommendation"]
    assert not any(c.startswith("EXCHANGE") for c in client.commands)
