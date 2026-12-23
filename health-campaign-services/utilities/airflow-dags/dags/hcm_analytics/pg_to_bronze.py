"""
pg_to_bronze -- load HCM Postgres straight into the ClickHouse bronze layer.

Where Kafka is not available, this DAG replaces Kafka + raw_event_to_bronze. It copies the HCM
Postgres tables of one tenant into the ClickHouse bronze tables (analytics.stg_*), then triggers
bronze_to_silver_task_orchestrator for exactly the time window it loaded. Silver and gold are the
pipeline's normal DAGs, unchanged.

    ensure_schema -> begin -> load_bronze -> end
                                  \\
                                   anything_loaded -> silver_window -> trigger_silver
                                   (skips silver when no bronze row is newer than the last window)

How rows get in
    ClickHouse reads Postgres itself:
        INSERT INTO analytics.stg_x SELECT ... FROM postgresql(pg_hcm, schema = ..., table = ...)
    pg_hcm is a ClickHouse named collection (server config) holding a read-only Postgres login, so
    no password appears in this file or in the SQL. Columns are mapped with
    raw_event_bronze_config.RAW_EVENT_BRONZE_TABLES (Postgres column -> bronze column): the same
    mapping the Kafka path uses, so bronze rows look the same either way. Each copied row gets a
    fresh event_id. Only simple predicates are sent to Postgres (ClickHouse pushes `col IN (...)` and
    `col > N` down), which keeps every statement well under a 5-minute Postgres statement timeout.

Which rows (Airflow Variables, all optional)
    pg_source_schema       Postgres schema = tenant (default "kb").
    pg_campaigns           JSON list of campaign names (project.name) whose full history was loaded.
                           Used only by the checklist loader (off by default, see PLAN).
    pg_reload_from         Cut-off, ISO time (default DEFAULT_RELOAD_FROM). Activity rows of projects
                           first seen after the initial load, and every activity row after a reload
                           into an empty ClickHouse, are read only from this time on.
    pg_overlap_minutes     Re-read window behind the newest bronze row (default 30).
    pg_to_bronze_schedule  Cron or preset for this DAG (default "@hourly").

    Every project of the schema is loaded (it is lookup data). Each other table is scoped through
    the table it hangs off: projects -> tasks, beneficiaries, staff, targets, stock, ...;
    beneficiaries -> individuals -> household members -> households -> addresses. Small
    tenant-wide tables (facility, product, attendance, PGR, expense, ...) are copied whole.

First run vs later runs
    A table whose bronze copy is empty is loaded in full (within its scope). After that a run reads
    a table only when Postgres reports a change: the insert/update/delete counters of
    pg_stat_user_tables are compared with the ones saved in analytics.pg_load_state. A changed table
    is read from (newest bronze lastmodifiedtime - pg_overlap_minutes): the persister can write a row
    after its lastmodifiedtime, and re-reading the overlap is harmless (bronze is a
    ReplacingMergeTree). Children of parents loaded in this run are fetched by parent id as well.

This file mentions airflow and dag, as Airflow's safe-mode DAG discovery requires.
"""
from __future__ import annotations

import logging
import os
import re
import sys
import tempfile
import time

import clickhouse_connect
import pendulum
from airflow.decorators import dag, task
from airflow.hooks.base import BaseHook
from airflow.models import Variable
from airflow.providers.standard.operators.trigger_dagrun import TriggerDagRunOperator

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from clickhouse_utils import get_clickhouse_client  # noqa: E402
from raw_event_bronze_config import RAW_EVENT_BRONZE_TABLES  # noqa: E402

log = logging.getLogger(__name__)

# --- settings -------------------------------------------------------------------------------------
# The ClickHouse database of the pipeline (bronze, silver and gold); the Connection's database must match.
DB = os.environ.get("HCM_CH_DATABASE", "analytics")
DDL_DIR = os.environ.get("PIPELINE_DDL_DIR", "/opt/airflow/ddl")
DEFAULT_SCHEMA = "kb"
DEFAULT_CAMPAIGNS: list[str] = []  # only the checklist loader (off by default) uses pg_campaigns
DEFAULT_RELOAD_FROM = "2026-12-22T00:00:00Z"
INSERT_SETTINGS = {"insert_null_as_default": 1, "max_threads": 1, "max_insert_threads": 1}
STATE_COLUMNS = ["pg_schema", "pg_table", "n_ins", "n_upd", "n_del"]

# Epoch-ms modification time. Tables without it (address, project_address, localization) are
# re-read by parent id, or whole within their scope when Postgres reports a change.
LMT_COLUMN = "lastmodifiedtime"

# Pseudo rows kept in analytics.pg_load_state next to the per-table counters:
#   RELOAD_MARK  the cut-off recorded when ensure_schema had to create an empty ClickHouse;
#   SILVER_MARK  the end of the last bronze window handed to silver, so rows loaded by a run that
#                failed before triggering silver are picked up by the next run.
RELOAD_MARK = ("__reload__", "from_ms")
SILVER_MARK = ("__silver__", "window_end_ms")

# Activity tables: rows created in the field. Only these are limited by the cut-off; everything
# else is reference data that silver looks up (projects, staff, facilities, products, checklist
# definitions, attendance registers, boundaries) and is always loaded whole.
ACTIVITY_TABLES = {
    "project_task", "project_beneficiary", "referral", "hf_referral", "user_action", "user_location", "stock",
    "stock_reconciliation_log", "eg_pgr_service_v2", "eg_wms_attendance_log", "eg_wms_attendance_summary",
    "eg_wms_muster_roll", "eg_expense_bill", "eg_expense_billdetail", "eg_expense_lineitem",
    "eg_push_device_tokens", "eg_service", "eg_service_attribute_value",
}

def _in_db(table: str) -> str:
    """The table name moved into DB (the upstream mapping names its bronze tables analytics.stg_*)."""
    return f"{DB}.{table.split('.', 1)[-1]}"


CONFIG = {entry["name"]: {**entry, "bronze_table": _in_db(entry["bronze_table"])}
          for entry in RAW_EVENT_BRONZE_TABLES}

# Tables that are not in the Kafka mapping but are needed here.
EXTRA_TABLES = {
    "boundary_relationship": {
        "bronze_table": f"{DB}.stg_boundary_relationship",
        "columns": {
            "id": "id", "tenantid": "tenant_id", "hierarchytype": "hierarchy_type", "code": "code",
            "boundarytype": "boundary_type", "parent": "parent",
            "ancestralmaterializedpath": "ancestral_materialized_path", "createdby": "created_by",
            "createdtime": "created_time", "lastmodifiedby": "last_modified_by",
            "lastmodifiedtime": "last_modified_time",
        },
    },
}

# Config name -> Postgres table, where they differ.
PG_TABLE = {"boundary_hierarchy_localization": "message"}


# --- the load plan, in dependency order ----------------------------------------------------------
# Each entry: (config name, Postgres schema ("{tenant}" or "public"), scope). Scope kinds:
#   ("where", sql)      a fixed Postgres predicate ({campaigns} and {tenant} are filled in)
#   ("all",)            the whole table of the tenant schema
#   ("ids", pg_col, [(parent, parent_pg_col[, extra bronze condition]), ...], batch, incr)
#                       rows whose pg_col is one of the parents' values already in bronze;
#                       incr = "parents": later runs re-read by parent id + lastmodifiedtime
#                                         (few parents on an indexed column: projects)
#                       incr = "scan":    later runs read lastmodifiedtime > watermark in Postgres and
#                                         keep only rows whose pg_col is in the parents (in ClickHouse)
#   ("refs", pg_col, [(parent, parent_pg_col), ...], batch)
#                       rows that parent rows point to but bronze does not hold yet
#   ("pages", part)     read by physical page ranges, see _load_by_pages (checklists)
PROJECT_CHILD = [("project", "id")]

PLAN = [
    ("project", "{tenant}", ("all",)),
    ("project_address", "{tenant}", ("ids", "projectid", PROJECT_CHILD, 2000, "parents")),
    ("project_staff", "{tenant}", ("ids", "projectid", PROJECT_CHILD, 2000, "parents")),
    ("project_facility", "{tenant}", ("ids", "projectid", PROJECT_CHILD, 2000, "parents")),
    ("project_target", "{tenant}", ("ids", "projectid", PROJECT_CHILD, 2000, "parents")),
    ("project_task", "{tenant}", ("ids", "projectid", PROJECT_CHILD, 150, "parents")),
    ("project_beneficiary", "{tenant}", ("ids", "projectid", PROJECT_CHILD, 300, "parents")),
    ("referral", "{tenant}", ("ids", "projectid", PROJECT_CHILD, 2000, "parents")),
    ("hf_referral", "{tenant}", ("ids", "projectid", PROJECT_CHILD, 2000, "parents")),
    ("user_action", "{tenant}", ("ids", "projectid", PROJECT_CHILD, 2000, "parents")),
    ("user_location", "{tenant}", ("ids", "projectid", PROJECT_CHILD, 2000, "parents")),
    ("stock", "{tenant}", ("ids", "referenceid", PROJECT_CHILD, 2000, "parents")),
    # Older beneficiaries that new tasks / referrals point to (registered before the cut-off).
    ("project_beneficiary", "{tenant}", ("refs", "clientreferenceid",
                                         [("project_task", "projectbeneficiaryclientreferenceid"),
                                          ("referral", "projectbeneficiaryclientreferenceid")], 2000)),
    ("task_resource", "{tenant}", ("ids", "taskid", [("project_task", "id")], 5000, "scan")),
    ("side_effect", "{tenant}", ("ids", "taskclientreferenceid",
                                 [("project_task", "clientreferenceid")], 5000, "scan")),
    ("individual", "{tenant}", ("ids", "clientreferenceid",
                                [("project_beneficiary", "beneficiaryclientreferenceid")], 5000, "scan")),
    ("household_member", "{tenant}", ("ids", "individualclientreferenceid",
                                      [("individual", "clientreferenceid")], 5000, "scan")),
    # Beneficiaries that are not individuals are households (household campaigns).
    ("household", "{tenant}", ("ids", "clientreferenceid",
                               [("household_member", "householdclientreferenceid"),
                                ("project_beneficiary", "beneficiaryclientreferenceid",
                                 "beneficiary_client_reference_id NOT IN "
                                 f"(SELECT client_reference_id FROM {DB}.stg_individual)")], 5000, "scan")),
    ("individual_address", "{tenant}", ("ids", "individualid", [("individual", "id")], 5000, "scan")),
    ("facility", "{tenant}", ("all",)),
    ("address", "{tenant}", ("ids", "id", [("household", "addressid"), ("individual_address", "addressid"),
                                          ("facility", "addressid"), ("project_task", "addressid")],
                             5000, "scan")),
    ("product", "{tenant}", ("all",)),
    ("product_variant", "{tenant}", ("all",)),
    ("stock_reconciliation_log", "{tenant}", ("all",)),
    ("eg_pgr_service_v2", "{tenant}", ("all",)),
    ("eg_pgr_address_v2", "{tenant}", ("all",)),
    ("eg_wms_attendance_register", "{tenant}", ("all",)),
    ("eg_wms_attendance_staff", "{tenant}", ("all",)),
    ("eg_wms_attendance_attendee", "{tenant}", ("all",)),
    ("eg_wms_attendance_log", "{tenant}", ("all",)),
    ("eg_wms_attendance_summary", "{tenant}", ("all",)),
    ("eg_wms_muster_roll", "{tenant}", ("all",)),
    ("eg_expense_bill", "{tenant}", ("all",)),
    ("eg_expense_billdetail", "{tenant}", ("all",)),
    ("eg_expense_lineitem", "{tenant}", ("all",)),
    ("eg_expense_party", "{tenant}", ("all",)),
    ("eg_push_device_tokens", "{tenant}", ("all",)),
    ("eg_service_definition", "{tenant}", ("all",)),
    # Checklist answers are not loaded by default (no dashboard needs them yet; 5 GB + 17 GB with no
    # usable index). To load the checklists of the pg_campaigns, uncomment:
    #   ("eg_service", "{tenant}", ("pages", "service")),
    #   ("eg_service_attribute_value", "{tenant}", ("pages", "attribute")),
    ("boundary_relationship", "public", ("where", "tenantid = '{tenant}'")),
    ("boundary_hierarchy_localization", "public",
     ("where", "tenantid = '{tenant}' AND module LIKE 'hcm-boundary-%'")),
]


# --- small helpers --------------------------------------------------------------------------------
def _cfg(name: str) -> dict:
    return CONFIG.get(name) or EXTRA_TABLES[name]


def _settings() -> tuple[str, list[str], int]:
    """(tenant schema, history campaigns, overlap minutes) from the Airflow Variables."""
    schema = Variable.get("pg_source_schema", default_var=DEFAULT_SCHEMA).strip()
    campaigns = Variable.get("pg_campaigns", default_var=DEFAULT_CAMPAIGNS, deserialize_json=True)
    overlap = int(Variable.get("pg_overlap_minutes", default_var=30))
    if not re.fullmatch(r"[a-z][a-z0-9_]{0,30}", schema):
        raise ValueError(f"pg_source_schema looks wrong: {schema!r}")
    return schema, list(campaigns), overlap


def _cutoff_ms() -> int:
    """The pg_reload_from Variable as epoch milliseconds."""
    reload_from = Variable.get("pg_reload_from", default_var=DEFAULT_RELOAD_FROM)
    return int(pendulum.parse(reload_from).timestamp() * 1000)


def _lit(value) -> str:
    """A ClickHouse string literal."""
    return "'" + str(value).replace("\\", "\\\\").replace("'", "\\'") + "'"


def _in_list(column: str, values) -> str:
    return f"`{column}` IN ({', '.join(_lit(v) for v in values)})"


def _split_sql(text: str) -> list[str]:
    """Splits a SQL file on ';' outside quotes and comments; drops comment-only pieces."""
    out, buf, i, n = [], [], 0, len(text)
    quote = None
    while i < n:
        c = text[i]
        if quote:
            buf.append(c)
            if c == "\\" and i + 1 < n:  # escaped character inside a quoted string
                buf.append(text[i + 1])
                i += 2
                continue
            if c == quote:
                quote = None
        elif c in ("'", '"', "`"):
            quote = c
            buf.append(c)
        elif text.startswith("--", i):  # line comment: skip to the end of the line
            j = text.find("\n", i)
            i = n if j < 0 else j
            continue
        elif text.startswith("/*", i):  # block comment
            j = text.find("*/", i + 2)
            i = n if j < 0 else j + 2
            continue
        elif c == ";":
            stmt = "".join(buf).strip()
            if stmt:
                out.append(stmt)
            buf = []
        else:
            buf.append(c)
        i += 1
    stmt = "".join(buf).strip()
    if stmt:
        out.append(stmt)
    return out


def _admin_client(database: str):
    """A ClickHouse client from the Airflow connection clickhouse_default, on the given database."""
    conn = BaseHook.get_connection("clickhouse_default")
    return clickhouse_connect.get_client(host=conn.host, port=conn.port or 8123, username=conn.login,
                                         password=conn.password or "", database=database,
                                         secure=str(conn.extra_dejson.get("secure", "")).lower() == "true",
                                         settings={"max_query_size": 10_000_000})


def _pg_columns(client, schema: str, table: str) -> set[str]:
    sql = f"DESCRIBE TABLE postgresql(pg_hcm, schema = {_lit(schema)}, table = {_lit(table)})"
    return {r[0] for r in client.query(sql).result_rows}


def _scalar(client, sql: str, **params):
    rows = client.query(sql, parameters=params or None).result_rows
    return rows[0][0] if rows else None


def _save_state(client, rows: list[list]) -> None:
    client.insert(f"{DB}.pg_load_state", rows, column_names=STATE_COLUMNS)


# --- loading one table ----------------------------------------------------------------------------
class _TableLoad:
    """Runs the INSERT ... SELECT FROM postgresql(...) statements of one PLAN entry and counts them."""

    def __init__(self, client, id_client, name: str, pg_schema: str, pg_table: str, pg_cols: set[str],
                 window_start: str):
        cfg = _cfg(name)
        self.client = client
        self.id_client = id_client
        self.bronze = cfg["bronze_table"]
        self.mapping = cfg["columns"]
        self.window_start = window_start
        self.statements = 0
        select = ["toString(generateUUIDv4())"] + [
            f"`{src}`" if src in pg_cols else f"NULL /* {src} absent */" for src in self.mapping
        ]
        self.insert_head = (
            f"INSERT INTO {self.bronze} ({', '.join(['event_id', *self.mapping.values()])})\n"
            f"SELECT {', '.join(select)}\n"
            f"FROM postgresql(pg_hcm, schema = {_lit(pg_schema)}, table = {_lit(pg_table)})\n"
        )

    def run(self, predicate: str) -> None:
        """One INSERT for the Postgres rows matching `predicate`."""
        self.client.command(self.insert_head + f"WHERE {predicate}", settings=INSERT_SETTINGS)
        self.statements += 1

    def _parent_ids_sqls(self, parents, only_new: bool) -> list[str]:
        # One query per parent (no UNION / ORDER BY): a value shared by two parents is fetched twice,
        # which bronze (ReplacingMergeTree) absorbs; one global DISTINCT over ~5 M ids did not fit a
        # 2 GiB per-query memory cap.
        sqls = []
        for parent, parent_pg_col, *parent_cond in parents:
            pcfg = _cfg(parent)
            col = pcfg["columns"][parent_pg_col]
            cond = f"{col} != ''" + "".join(f" AND {c}" for c in parent_cond)
            if only_new:
                cond += f" AND _ingested_at >= toDateTime64({_lit(self.window_start)}, 3)"
            sqls.append(f"SELECT DISTINCT toString({col}) AS v FROM {pcfg['bronze_table']} WHERE {cond}")
        return sqls

    def by_parent_ids(self, pg_col: str, parents, batch: int, only_new: bool, extra: str | None) -> None:
        """Rows whose pg_col is a parent value in bronze (only parents loaded in this run when
        only_new), `batch` values per statement, optionally AND `extra`."""
        suffix = f" AND {extra}" if extra else ""
        for ids_sql in self._parent_ids_sqls(parents, only_new):
            ids = []
            with self.id_client.query_row_block_stream(ids_sql) as stream:
                for block in stream:
                    for (value,) in block:
                        ids.append(value)
                        if len(ids) >= batch:
                            self.run(_in_list(pg_col, ids) + suffix)
                            ids = []
            if ids:
                self.run(_in_list(pg_col, ids) + suffix)

    def by_scan(self, pg_col: str, parents, watermark: str) -> None:
        """Rows changed after the watermark (filtered in Postgres) whose pg_col is a parent value in
        bronze (filtered in ClickHouse)."""
        member = " UNION ALL ".join(
            f"SELECT toString({_cfg(p)['columns'][c]}) FROM {_cfg(p)['bronze_table']}" for p, c, *_ in parents)
        self.run(f"{watermark} AND toString(`{pg_col}`) IN ({member})")

    def missing_refs(self, pg_col: str, parents, batch: int, all_parents: bool) -> None:
        """Rows that parent rows point to (parent column = our pg_col) but bronze does not hold yet.
        Checks every parent row after a reload, else only the parents loaded in this run."""
        own = f"SELECT {self.mapping[pg_col]} FROM {self.bronze}"
        recent = "" if all_parents else f" AND _ingested_at >= toDateTime64({_lit(self.window_start)}, 3)"
        for parent, parent_pg_col in parents:
            pcfg = _cfg(parent)
            col = pcfg["columns"][parent_pg_col]
            ids_sql = (f"SELECT DISTINCT toString({col}) AS v FROM {pcfg['bronze_table']} "
                       f"WHERE {col} != ''{recent} AND {col} NOT IN ({own})")
            ids = [r[0] for r in self.id_client.query(ids_sql).result_rows]
            for i in range(0, len(ids), batch):
                self.run(_in_list(pg_col, ids[i:i + batch]))


# --- tasks ----------------------------------------------------------------------------------------
@task
def ensure_schema() -> bool:
    """Creates database `analytics` and every table / view from DDL_DIR when they are missing (a
    ClickHouse without a persistent volume starts empty after a restart). Records the cut-off
    (RELOAD_MARK) so that only activity from pg_reload_from on is reloaded. Returns True when it
    had to create the schema."""
    client = _admin_client("default")
    exists = _scalar(client, f"SELECT count() FROM system.tables WHERE database = '{DB}' AND name = 'stg_project'")
    if exists:
        log.info("%s schema present", DB)
        return False
    client.command(f"CREATE DATABASE IF NOT EXISTS {DB}")
    client = _admin_client(DB)
    for name in sorted(f for f in os.listdir(DDL_DIR) if f.endswith(".sql")):
        with open(os.path.join(DDL_DIR, name), encoding="utf-8") as fh:
            statements = _split_sql(fh.read())
        log.info("%s: %d statements", name, len(statements))
        for stmt in statements:
            client.command(stmt, settings={"allow_experimental_refreshable_materialized_view": 1})
    from_ms = _cutoff_ms()
    _save_state(client, [[*RELOAD_MARK, from_ms, 0, 0]])
    log.info("empty ClickHouse: activity tables will be loaded from %d", from_ms)
    return True


@task
def begin() -> str:
    """Start of this run's bronze window (ClickHouse server time, minus 1 s of slack)."""
    return str(_scalar(get_clickhouse_client(), "SELECT toString(now64(3) - INTERVAL 1 SECOND)"))


@task
def load_bronze(window_start: str) -> dict:
    """Loads every PLAN entry; returns per-table statistics (mode, changed, statements, rows, seconds)."""
    schema, campaigns, overlap_minutes = _settings()
    client = get_clickhouse_client()
    id_client = get_clickhouse_client()  # second session: id lists stream while INSERTs run
    campaigns_sql = ", ".join(_lit(c) for c in campaigns)

    stats_rows = client.query(
        "SELECT schemaname, relname, n_tup_ins, n_tup_upd, n_tup_del "
        "FROM postgresql(pg_hcm, schema = 'pg_catalog', table = 'pg_stat_user_tables') "
        f"WHERE schemaname IN ({_lit(schema)}, 'public')").result_rows
    pg_stats = {(r[0], r[1]): (int(r[2]), int(r[3]), int(r[4])) for r in stats_rows}
    saved = {
        (r[0], r[1]): (int(r[2]), int(r[3]), int(r[4]))
        for r in client.query(
            "SELECT pg_schema, pg_table, argMax(n_ins, loaded_at), argMax(n_upd, loaded_at), "
            f"argMax(n_del, loaded_at) FROM {DB}.pg_load_state GROUP BY 1, 2").result_rows
    }
    # After a reload into an empty ClickHouse every activity table starts at the cut-off (from_ms).
    # Otherwise only the children of projects seen for the first time do (cutoff_ms), so a new
    # campaign brings its new rows but not its history.
    from_ms = saved.get(RELOAD_MARK, (0,))[0]
    cutoff_ms = from_ms or _cutoff_ms()
    if from_ms:
        log.info("activity tables are read from cut-off %d (reload after data loss)", from_ms)
    summary = {}

    for name, pg_schema_tpl, scope in PLAN:
        started = time.monotonic()
        pg_schema = pg_schema_tpl.format(tenant=schema)
        pg_table = PG_TABLE.get(name, name)
        try:
            pg_cols = _pg_columns(client, pg_schema, pg_table)
        except Exception as exc:  # noqa: BLE001 -- table absent in this schema
            log.warning("%s: cannot read %s.%s (%s); skipped", name, pg_schema, pg_table, exc)
            continue
        load = _TableLoad(client, id_client, name, pg_schema, pg_table, pg_cols, window_start)
        lmt_pg = LMT_COLUMN if LMT_COLUMN in load.mapping and LMT_COLUMN in pg_cols else None
        floor = f"`{lmt_pg}` >= {from_ms}" if from_ms and lmt_pg and name in ACTIVITY_TABLES else None

        before = _scalar(client, f"SELECT count() FROM {load.bronze}") or 0
        stats_now = pg_stats.get((pg_schema, pg_table))
        changed = stats_now is None or saved.get((pg_schema, pg_table)) != stats_now
        # "full" = never loaded since ClickHouse started empty. A table whose scope is simply empty
        # (e.g. no side effects) is recorded in pg_load_state, so it is not re-read in full every run.
        mode = "full" if before == 0 and (pg_schema, pg_table) not in saved else "incr"
        if scope[0] == "pages" and (pg_schema, pg_table) not in saved:
            mode = "full"  # a page-range load that stopped half way is redone whole

        watermark = None
        if mode == "incr" and lmt_pg:
            wm_value = int(_scalar(client, f"SELECT max({load.mapping[lmt_pg]}) FROM {load.bronze}") or 0)
            wm_value -= overlap_minutes * 60_000
            if floor:
                wm_value = max(wm_value, from_ms - 1)
            watermark = f"`{lmt_pg}` > {wm_value}"

        kind = scope[0]
        if kind in ("where", "all"):
            base = scope[1].format(campaigns=campaigns_sql, tenant=schema) if kind == "where" else "1 = 1"
            if mode == "full":
                load.run(f"({base}) AND {floor}" if floor else base)
            elif changed:
                load.run(f"({base}) AND {watermark}" if watermark else base)
            if name == "project" and mode == "incr":
                # Projects not in bronze yet, e.g. of a campaign unchanged since before the watermark.
                # The table is small; the membership test runs in ClickHouse.
                load.run(f"toString(`id`) NOT IN (SELECT toString({load.mapping['id']}) FROM {load.bronze})")
        elif kind == "pages":
            if mode == "full" or changed:
                load.statements += _load_by_pages(client, scope[1], schema, campaigns, pg_table, load.bronze,
                                                  load.mapping, pg_cols, watermark if mode == "incr" else floor)
        elif kind == "refs":
            _, pg_col, parents, batch = scope
            load.missing_refs(pg_col, parents, batch, all_parents=bool(from_ms))
        else:  # "ids"
            _, pg_col, parents, batch, incr = scope
            if pg_col not in pg_cols:
                log.warning("%s: Postgres has no column %s; skipped", name, pg_col)
                continue
            if mode == "full":
                load.by_parent_ids(pg_col, parents, batch, only_new=False, extra=floor)
            else:
                new_floor = f"`{lmt_pg}` >= {cutoff_ms}" if lmt_pg and name in ACTIVITY_TABLES else None
                load.by_parent_ids(pg_col, parents, batch, only_new=True, extra=new_floor)
                if changed and watermark:
                    if incr == "parents":
                        load.by_parent_ids(pg_col, parents, batch, only_new=False, extra=watermark)
                    else:
                        load.by_scan(pg_col, parents, watermark)

        after = _scalar(client, f"SELECT count() FROM {load.bronze}") or 0
        if stats_now is not None and (mode == "full" or changed) and kind != "refs":
            _save_state(client, [[pg_schema, pg_table, *stats_now]])
        key = f"{name}_refs" if kind == "refs" else name
        summary[key] = {"mode": mode, "changed": changed, "statements": load.statements,
                        "rows_inserted": after - before, "seconds": round(time.monotonic() - started, 1)}
        log.info("%s -> %s: %s", key, load.bronze, summary[key])

    _rebuild_boundary_levels(client)
    return summary


# --- checklists: page-range loader (off by default) -----------------------------------------------
PAGES_PER_CHUNK = 10_000  # ~80 MB of heap per COPY: a TID range scan, seconds each
MAX_EXCLUDED_SERVICES = 200_000


def _pg_connect():
    """Read-only Postgres login from DATABASE_URL, SSL required unless the URL says otherwise."""
    import psycopg2  # noqa: PLC0415 -- only the checklist loader needs it

    url = os.environ["DATABASE_URL"]
    kwargs = {} if "sslmode=" in url else {"sslmode": "require"}
    conn = psycopg2.connect(url, application_name="pg_to_bronze", **kwargs)
    conn.autocommit = True
    return conn


def _load_by_pages(client, part: str, schema: str, campaigns: list[str], pg_table: str, bronze: str,
                   mapping: dict, pg_cols: set[str], watermark: str | None) -> int:
    """Loads a checklist table of the given campaigns; returns the number of COPY statements.

    eg_service and eg_service_attribute_value have no index on any column that scopes them, so a
    filtered read is a full scan, too slow for one statement under the Postgres timeout. Instead
    the table is read in physical page ranges (ctid >= '(a,0)' AND ctid < '(b,0)': a TID range scan
    that touches only those pages), the scope filter applied in Postgres, and each piece streamed to
    ClickHouse as CSV through a temp file.
        part "service"    rows whose servicedefid is a definition of the campaigns (code "<campaign>.…")
        part "attribute"  rows whose referenceid is not a service of another campaign
    """
    conn = _pg_connect()
    cur = conn.cursor()
    tbl = f'"{schema}"."{pg_table}"'
    cur.execute(f'SELECT id FROM "{schema}".eg_service_definition '
                "WHERE split_part(code, '.', 1) = ANY(%s)", (campaigns,))
    def_ids = [r[0] for r in cur.fetchall()]
    if not def_ids:
        log.warning("%s: no checklist definitions for %s; nothing to load", pg_table, campaigns)
        conn.close()
        return 0

    if part == "service":
        scope_sql = cur.mogrify("servicedefid = ANY(%s)", (def_ids,)).decode()
    else:
        cur.execute(f'SELECT count(*) FROM "{schema}".eg_service WHERE NOT (servicedefid = ANY(%s))', (def_ids,))
        n_other = cur.fetchone()[0]
        if n_other == 0:
            scope_sql = "TRUE"
        elif n_other <= MAX_EXCLUDED_SERVICES:
            cur.execute(f'SELECT id FROM "{schema}".eg_service WHERE NOT (servicedefid = ANY(%s))', (def_ids,))
            scope_sql = cur.mogrify("NOT (referenceid = ANY(%s))", ([r[0] for r in cur.fetchall()],)).decode()
        else:  # many services of other campaigns: look each answer's service up (indexed on id)
            scope_sql = cur.mogrify(
                f'NOT EXISTS (SELECT 1 FROM "{schema}".eg_service s WHERE s.id = referenceid '
                "AND NOT (s.servicedefid = ANY(%s)))", (def_ids,)).decode()
        log.info("%s: %d services of other campaigns excluded", pg_table, n_other)
    if watermark:
        scope_sql += " AND " + watermark.replace("`", '"')

    src_cols = [c for c in mapping if c in pg_cols]
    bronze_cols = ["event_id"] + [mapping[c] for c in src_cols]
    select = "gen_random_uuid()::text, " + ", ".join(
        f'"{c}"' if c in ("createdtime", "lastmodifiedtime") else f'"{c}"::text' for c in src_cols)
    cur.execute("SELECT pg_relation_size(%s::regclass) / current_setting('block_size')::int", (tbl,))
    pages = int(cur.fetchone()[0])
    statements = 0
    started = time.monotonic()
    for first in range(0, pages + 1, PAGES_PER_CHUNK):
        last = first + PAGES_PER_CHUNK
        sql = (f"COPY (SELECT {select} FROM {tbl} WHERE ctid >= '({first},0)'::tid "
               f"AND ctid < '({last},0)'::tid AND {scope_sql}) TO STDOUT WITH (FORMAT csv)")
        with tempfile.TemporaryFile() as buf:
            cur.copy_expert(sql, buf)
            statements += 1
            if buf.tell():
                buf.seek(0)
                client.raw_insert(bronze, column_names=bronze_cols, fmt="CSV",
                                  insert_block=iter(lambda f=buf: f.read(1 << 20), b""),
                                  settings={**INSERT_SETTINGS, "input_format_csv_empty_as_default": 1})
        if statements % 20 == 0:
            log.info("%s: pages %d / %d (%.0f s)", pg_table, last, pages, time.monotonic() - started)
    conn.close()
    return statements


# --- boundary levels ------------------------------------------------------------------------------
def _rebuild_boundary_levels(client) -> None:
    """Rebuilds lkp_boundary_levels: boundary code -> level_one_code .. level_nine_code, walking the
    `parent` links up to the root (same rule as gen_sql_silver.py). Stands in for the
    boundary-service lookup, which needs a login. A few thousand rows, rebuilt every run."""
    levels = ["level_one_code", "level_two_code", "level_three_code", "level_four_code", "level_five_code",
              "level_six_code", "level_seven_code", "level_eight_code", "level_nine_code"]
    walk_codes = ", ".join(f"a{i}.code" for i in range(len(levels)))
    walk_parents = ", ".join(f"a{i}.parent" for i in range(len(levels)))
    joins = "\n".join(
        f"LEFT JOIN nodes AS a{i} ON a{i}.tenant_id = a0.tenant_id AND a{i}.hierarchy_type = a0.hierarchy_type "
        f"AND a{i}.code = a{i - 1}.parent" for i in range(1, len(levels)))
    level_sel = ", ".join(f"if(chain_complete, path[{i + 1}], '') AS {c}" for i, c in enumerate(levels))
    client.command(f"TRUNCATE TABLE {DB}.lkp_boundary_levels")
    client.command(f"""
INSERT INTO {DB}.lkp_boundary_levels
WITH nodes AS (
    SELECT tenant_id, hierarchy_type, code, argMax(parent, last_modified_time) AS parent
    FROM {DB}.stg_boundary_relationship FINAL
    WHERE code != ''
    GROUP BY tenant_id, hierarchy_type, code
)
SELECT tenant_id, hierarchy_type, boundary_code, {level_sel}, chain_complete
FROM (
    SELECT tenant_id, hierarchy_type, boundary_code,
           arrayFirstIndex(p -> p = '', up_parents) AS root_hop,
           root_hop > 0 AND up_codes[root_hop] != '' AS chain_complete,
           arrayReverse(arraySlice(up_codes, 1, root_hop)) AS path
    FROM (
        SELECT a0.tenant_id AS tenant_id, a0.hierarchy_type AS hierarchy_type, a0.code AS boundary_code,
               [{walk_codes}] AS up_codes, [{walk_parents}] AS up_parents
        FROM nodes AS a0
        {joins}
    )
)
SETTINGS join_use_nulls = 0""")
    log.info("lkp_boundary_levels: %s rows", _scalar(client, f"SELECT count() FROM {DB}.lkp_boundary_levels"))


# --- handing the window to silver -----------------------------------------------------------------
@task
def end() -> str:
    """End of this run's bronze window (ClickHouse server time, plus 1 s of slack)."""
    return str(_scalar(get_clickhouse_client(), "SELECT toString(now64(3) + INTERVAL 1 SECOND)"))


def _silver_mark(client) -> int:
    value = _scalar(client, f"SELECT argMax(n_ins, loaded_at) FROM {DB}.pg_load_state "
                            f"WHERE pg_schema = {_lit(SILVER_MARK[0])} AND pg_table = {_lit(SILVER_MARK[1])}")
    return int(value or 0)


@task.short_circuit
def anything_loaded(summary: dict) -> bool:
    """Continues to silver only when some bronze row is newer than the last window given to silver."""
    client = get_clickhouse_client()
    newest = int(_scalar(client, f"SELECT toUnixTimestamp64Milli(max(_ingested_at)) FROM merge('{DB}', '^stg_')")
                 or 0)
    mark = _silver_mark(client)
    log.info("rows inserted this run: %d; newest bronze row %d, silver done up to %d",
             sum(v["rows_inserted"] for v in summary.values()), newest, mark)
    return newest > mark


@task
def silver_window(finish: str) -> dict:
    """The silver window: from the end of the previous one to the end of this run. Saves the new end."""
    client = get_clickhouse_client()
    start_ms = _silver_mark(client)
    window_end = pendulum.parse(finish.replace(" ", "T"), tz="UTC")
    _save_state(client, [[*SILVER_MARK, int(window_end.timestamp() * 1000), 0, 0]])
    start = pendulum.from_timestamp(start_ms / 1000, tz="UTC")
    return {"start_time": start.to_iso8601_string(), "end_time": window_end.to_iso8601_string()}


@dag(
    dag_id="pg_to_bronze",
    description="HCM Postgres -> ClickHouse bronze, then bronze -> silver for the loaded window.",
    schedule=Variable.get("pg_to_bronze_schedule", default_var="@hourly"),
    start_date=pendulum.datetime(2026, 12, 22, tz="UTC"),
    catchup=False,
    max_active_runs=1,
    dagrun_timeout=pendulum.duration(hours=6),
    tags=["clickhouse-analytics", "postgres", "bronze"],
)
def pg_to_bronze():
    created = ensure_schema()
    start = begin()
    created >> start
    summary = load_bronze(start)
    finish = end()
    summary >> finish
    gate = anything_loaded(summary)
    window = silver_window(finish)
    gate >> window
    TriggerDagRunOperator(
        task_id="trigger_silver",
        trigger_dag_id="bronze_to_silver_task_orchestrator",
        conf=window,
        wait_for_completion=False,
    ).set_upstream(window)


dag = pg_to_bronze()
