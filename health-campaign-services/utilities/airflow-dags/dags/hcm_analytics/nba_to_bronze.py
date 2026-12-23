"""
nba_to_bronze -- copy the supervisor next-best-action results from Postgres into ClickHouse bronze.

The next-best-action job (supervisor_next_best_action_daily) saves its cards in the team's Postgres, schema nba.
This DAG copies the tables and views named in NBA_TABLES (default: recommendation,decision,run) into ClickHouse as
stg_nba_<name>, so the dashboards can read them next to the HCM data (area names, rounds, teams) with one database.

How:
    The tables are small (thousands of rows), so each run copies it whole: rows are loaded into
    stg_nba_<name>__load, then swapped in with EXCHANGE TABLES, so readers never see a half-loaded table. A whole
    copy also carries updated rows (is_current) and deleted ones. A view is copied as its result
    (nba.action_list keeps the job's own "solved" logic this way). A column added in Postgres rebuilds the table.

    ClickHouse can't reach the team's Postgres, so Airflow reads it (psycopg, read-only session) and writes
    ClickHouse through the connection clickhouse_default.

Settings:
    Postgres: INSIGHTS_DATABASE_URL, or INSIGHTS_DB_HOST / _PORT / _NAME / _USER / _PASSWORD (the same settings as
    the next-best-action DAG); schema NBA_SOURCE_SCHEMA (default nba); NBA_TABLES, comma-separated names of the
    tables or views to copy (default recommendation,decision,run; run holds the rules and thresholds of each
    run, which the rule-feedback chart lists).
    Airflow Variable nba_to_bronze_schedule (default every 5 minutes; a run takes seconds).
"""
from __future__ import annotations

import datetime as dt
import json
import logging
import os
import sys
import uuid

from airflow.decorators import dag, task
from airflow.models import Variable

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from clickhouse_utils import get_clickhouse_client  # noqa: E402

log = logging.getLogger(__name__)

SCHEMA = os.environ.get("NBA_SOURCE_SCHEMA", "nba")
TABLES = [t.strip() for t in os.environ.get("NBA_TABLES", "recommendation,decision,run").split(",") if t.strip()]
PREFIX = "stg_nba_"
BATCH = 20_000

# Postgres type (information_schema udt_name) -> ClickHouse type. Arrays keep their element type.
TYPES = {
    "text": "String", "varchar": "String", "bpchar": "String", "uuid": "String", "jsonb": "String", "json": "String",
    "int2": "Int16", "int4": "Int32", "int8": "Int64", "float4": "Float32", "float8": "Float64", "numeric": "Float64",
    "bool": "Bool", "date": "Date32", "timestamptz": "DateTime64(6, 'UTC')", "timestamp": "DateTime64(6)",
}


def ch_type(udt: str, nullable: bool) -> str:
    """ClickHouse type of one Postgres column. Arrays can't be Nullable: a NULL array is loaded as []."""
    if udt.startswith("_"):
        return f"Array({TYPES.get(udt[1:], 'String')})"
    base = TYPES.get(udt, "String")
    return f"Nullable({base})" if nullable else base


def create_sql(table: str, columns: list[dict], order_by: list[str]) -> str:
    """CREATE TABLE for one copied table; order_by is the Postgres primary key (empty: no order)."""
    cols = ",\n    ".join(f"`{c['name']}` {ch_type(c['udt'], c['nullable'])}" for c in columns)
    keys = [k for k in order_by if not next(c for c in columns if c["name"] == k)["nullable"]]
    order = f"({', '.join(f'`{k}`' for k in keys)})" if keys else "tuple()"
    return f"CREATE TABLE {table} (\n    {cols}\n) ENGINE = MergeTree ORDER BY {order}"


def convert(value, udt: str):
    """One Postgres value as clickhouse-connect wants it."""
    if udt.startswith("_"):
        return [convert(v, udt[1:]) for v in value] if value is not None else []
    if value is None:
        return None
    if udt in ("jsonb", "json"):
        return value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    if isinstance(value, uuid.UUID):
        return str(value)
    if udt == "numeric":
        return float(value)
    return value


def pg_connect_args(env=os.environ) -> dict:
    """psycopg.connect arguments: INSIGHTS_DATABASE_URL if set, else the INSIGHTS_DB_* settings."""
    if env.get("INSIGHTS_DATABASE_URL"):
        return {"conninfo": env["INSIGHTS_DATABASE_URL"]}
    names = {"host": "INSIGHTS_DB_HOST", "dbname": "INSIGHTS_DB_NAME", "user": "INSIGHTS_DB_USER",
             "password": "INSIGHTS_DB_PASSWORD"}
    missing = [n for n in names.values() if not env.get(n)]
    if missing:
        raise RuntimeError(f"settings missing: {', '.join(missing)}")
    return {**{k: env[n] for k, n in names.items()}, "port": env.get("INSIGHTS_DB_PORT") or "5432"}


OBJECTS_SQL = """
SELECT c.relname, c.relkind
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = %s AND c.relname = ANY (%s) AND c.relkind IN ('r', 'v', 'm') ORDER BY c.relname
"""
COLUMNS_SQL = """
SELECT column_name, udt_name, is_nullable = 'YES' FROM information_schema.columns
WHERE table_schema = %s AND table_name = %s ORDER BY ordinal_position
"""
PK_SQL = """
SELECT a.attname FROM pg_index i
JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
WHERE i.indrelid = (quote_ident(%s) || '.' || quote_ident(%s))::regclass AND i.indisprimary
ORDER BY array_position(i.indkey::int2[], a.attnum)
"""


def copy_object(pg, client, name: str, kind: str) -> int:
    """Copies one table or view into stg_nba_<name>; returns the row count."""
    with pg.cursor() as cur:
        cur.execute(COLUMNS_SQL, (SCHEMA, name))
        columns = [{"name": n, "udt": u, "nullable": bool(nl)} for n, u, nl in cur.fetchall()]
        pk = []
        if kind == "r":
            cur.execute(PK_SQL, (SCHEMA, name))
            pk = [r[0] for r in cur.fetchall()]
    target, load = PREFIX + name, PREFIX + name + "__load"
    client.command(f"DROP TABLE IF EXISTS {load}")
    client.command(create_sql(load, columns, pk))
    names = [c["name"] for c in columns]
    udts = [c["udt"] for c in columns]
    quoted = ", ".join('"' + n.replace('"', '""') + '"' for n in names)
    n_rows = 0
    with pg.cursor(name=f"copy_{name}") as cur:
        cur.itersize = BATCH
        cur.execute(f'SELECT {quoted} FROM "{SCHEMA}"."{name}"')
        while True:
            batch = cur.fetchmany(BATCH)
            if not batch:
                break
            rows = [[convert(v, u) for v, u in zip(row, udts, strict=True)] for row in batch]
            client.insert(load, rows, column_names=names)
            n_rows += len(rows)
    same = client.query(f"SELECT groupArray(name) FROM (SELECT name FROM system.columns WHERE database = "
                        f"currentDatabase() AND table = '{target}' ORDER BY position)").result_rows[0][0] == names
    if same:
        client.command(f"EXCHANGE TABLES {load} AND {target}")
        client.command(f"DROP TABLE {load}")
    else:
        client.command(f"DROP TABLE IF EXISTS {target}")
        client.command(f"RENAME TABLE {load} TO {target}")
    log.info("%s.%s -> %s: %s rows%s", SCHEMA, name, target, n_rows, "" if same else " (table rebuilt)")
    return n_rows


@dag(
    dag_id="nba_to_bronze",
    schedule=Variable.get("nba_to_bronze_schedule", default_var="*/5 * * * *"),
    start_date=dt.datetime(2026, 12, 23),
    catchup=False,
    max_active_runs=1,
    tags=["clickhouse-analytics", "postgres", "bronze", "nba"],
    doc_md=__doc__,
)
def nba_to_bronze():
    @task
    def copy_all() -> dict:
        import psycopg

        client = get_clickhouse_client()
        counts = {}
        with psycopg.connect(**pg_connect_args()) as pg:
            pg.read_only = True
            with pg.cursor() as cur:
                cur.execute(OBJECTS_SQL, (SCHEMA, TABLES))
                objects = cur.fetchall()
            missing = sorted(set(TABLES) - {name for name, _ in objects})
            if missing:
                raise RuntimeError(f"not in Postgres schema {SCHEMA}: {', '.join(missing)}")
            for name, kind in objects:
                counts[name] = copy_object(pg, client, name, kind)
        return counts

    copy_all()


nba_to_bronze()
