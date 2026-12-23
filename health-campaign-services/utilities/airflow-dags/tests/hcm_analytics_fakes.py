"""Stand-ins for Airflow, pendulum and ClickHouse, so the hcm_analytics DAG files load and run without them.

The upstream helpers that build.sh fetches (clickhouse_utils, raw_event_bronze_config) are replaced too: the
tests check our own code, with a made-up column mapping that covers every table in pg_to_bronze.PLAN.
"""
import contextlib
import datetime as dt
import importlib
import re
import sys
from pathlib import Path
from types import ModuleType

DAGS = Path(__file__).parents[1] / "dags" / "hcm_analytics"

# Postgres columns the load plan scopes on; every made-up table has all of them.
PG_COLUMNS = ["id", "tenantid", "projectid", "referenceid", "clientreferenceid", "taskid", "taskclientreferenceid",
              "individualid", "individualclientreferenceid", "addressid", "beneficiaryclientreferenceid",
              "householdclientreferenceid", "projectbeneficiaryclientreferenceid", "lastmodifiedtime"]


class Moment(dt.datetime):
    """The bit of pendulum's DateTime that pg_to_bronze uses."""

    def to_iso8601_string(self):
        return self.isoformat().replace("+00:00", "Z")


def _parse(text, tz=None):
    value = dt.datetime.fromisoformat(text.replace("Z", "+00:00"))
    if value.tzinfo is None:
        value = value.replace(tzinfo=dt.UTC)
    return Moment.fromtimestamp(value.timestamp(), dt.UTC)


def load_dag_module(monkeypatch, name, variables=None, client=None):
    """Imports dags/hcm_analytics/<name>.py with the stand-ins in place; get_clickhouse_client returns `client`."""
    variables = variables or {}

    def module(module_name, **attrs):
        m = ModuleType(module_name)
        m.__dict__.update(attrs)
        monkeypatch.setitem(sys.modules, module_name, m)

    def task(f=None, **_):
        return f if f else (lambda g: g)
    task.short_circuit = lambda f: f

    class Variable:
        @staticmethod
        def get(key, default_var=None, deserialize_json=False):
            return variables.get(key, default_var)

    for package in ("airflow", "airflow.hooks", "airflow.providers", "airflow.providers.standard",
                    "airflow.providers.standard.operators"):
        module(package)
    module("airflow.decorators", dag=lambda **_: lambda f: lambda: None, task=task)  # the DAG body never runs
    module("airflow.hooks.base", BaseHook=object)
    module("airflow.models", Variable=Variable)
    module("airflow.providers.standard.operators.trigger_dagrun", TriggerDagRunOperator=object)
    module("clickhouse_connect", get_client=None)
    module("pendulum", parse=_parse, from_timestamp=lambda ts, tz=None: Moment.fromtimestamp(ts, dt.UTC),
           datetime=lambda *a, **k: None, duration=lambda **k: dt.timedelta(**k))
    module("clickhouse_utils", get_clickhouse_client=lambda: client)
    module("raw_event_bronze_config", RAW_EVENT_BRONZE_TABLES=[])
    monkeypatch.syspath_prepend(str(DAGS))
    monkeypatch.delitem(sys.modules, name, raising=False)
    mod = importlib.import_module(name)
    monkeypatch.setitem(sys.modules, name, mod)
    if name == "pg_to_bronze":
        mod.CONFIG = {table: {"bronze_table": f"analytics.stg_{table}",
                              "columns": {c: f"b_{c}" for c in PG_COLUMNS}} for table, _, _ in mod.PLAN}
    return mod


class Result:
    def __init__(self, rows):
        self.result_rows = rows


class FakeClickHouse:
    """Answers the questions pg_to_bronze asks ClickHouse and records every statement it runs.

    pg_counts:   Postgres insert/update/delete counters reported for every table
    saved:       rows of analytics.pg_load_state (pg_schema, pg_table, n_ins, n_upd, n_del)
    bronze_rows: count() of every bronze table
    parent_ids:  values every parent id query returns
    """

    def __init__(self, pg_counts=(5, 5, 5), saved=(), bronze_rows=0, parent_ids=("p1", "p2", "p3"),
                 max_lmt=1_800_000_000_000, missing_tables=(), newest_ms=0, silver_mark_ms=0, schema_exists=1):
        self.pg_counts, self.saved, self.bronze_rows = pg_counts, list(saved), bronze_rows
        self.parent_ids, self.max_lmt, self.missing_tables = list(parent_ids), max_lmt, set(missing_tables)
        self.newest_ms, self.silver_mark_ms, self.schema_exists = newest_ms, silver_mark_ms, schema_exists
        self.commands, self.inserts, self.queries = [], [], []

    def query(self, sql, parameters=None):
        self.queries.append(sql)
        if sql.startswith("DESCRIBE"):
            if re.search(r"table = '([^']+)'", sql)[1] in self.missing_tables:
                raise RuntimeError("relation does not exist")
            return Result([(c,) for c in PG_COLUMNS])
        if "pg_stat_user_tables" in sql:
            tables = [t for t, _, _ in sys.modules["pg_to_bronze"].PLAN] + ["boundary_relationship", "message"]
            return Result([(s, t, *self.pg_counts) for t in tables for s in ("kb", "public")])
        if "pg_load_state GROUP BY" in sql:
            return Result(self.saved)
        if "FROM analytics.pg_load_state WHERE" in sql:
            return Result([(self.silver_mark_ms,)])
        if "system.tables" in sql:
            return Result([(self.schema_exists,)])
        if "max(_ingested_at)" in sql:
            return Result([(self.newest_ms,)])
        if "now64" in sql:
            return Result([("2026-12-23 10:00:00.000",)])
        if sql.startswith("SELECT count()"):
            return Result([(self.bronze_rows,)])
        if sql.startswith("SELECT max("):
            return Result([(self.max_lmt,)])
        if "SELECT DISTINCT" in sql:
            return Result([(v,) for v in self.parent_ids])
        return Result([(0,)])

    @contextlib.contextmanager
    def query_row_block_stream(self, sql):
        self.queries.append(sql)
        yield [[(v,) for v in self.parent_ids]]

    def command(self, sql, settings=None):
        self.commands.append(sql)

    def insert(self, table, rows, column_names=None):
        self.inserts.append((table, rows))

    def loads_of(self, table):
        """INSERT statements that read the given Postgres table."""
        return [c for c in self.commands if f"table = '{table}')" in c]
