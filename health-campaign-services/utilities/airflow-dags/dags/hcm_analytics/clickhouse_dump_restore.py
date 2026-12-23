"""clickhouse_dump_restore: copies every ClickHouse database into this Airflow container and back.

For resizing the ClickHouse service on a stack without persistent volumes: a redeploy starts ClickHouse
empty. Run `clickhouse_dump` while the pipeline DAGs are paused, redeploy ClickHouse, then run
`clickhouse_restore`. The dump never leaves the cluster (it is written to DUMP_DIR in this container).

What is copied, from every database except the system ones:
  - access entities (SHOW ACCESS: users, grants, row policies); entities from users.xml already exist and
    are skipped on restore
  - table definitions (system.tables.create_table_query), and the rows of every MergeTree-family table as
    zstd-compressed Native files, one per table
Restore order: databases, access, tables, rows, views, materialized views (last, so incremental views do
not fire on restored rows and refreshable views find their sources), then row counts are compared with the
dump; a mismatch fails the task.

Connection: Airflow Connection clickhouse_default (HTTP).
"""
from __future__ import annotations

import json
import logging
import os
import shutil
import time
from concurrent.futures import ThreadPoolExecutor

import pendulum
from airflow.sdk import dag, task

log = logging.getLogger(__name__)

DUMP_DIR = os.environ.get("CLICKHOUSE_DUMP_DIR", "/opt/airflow/chdump")
SKIP_DATABASES = ("system", "INFORMATION_SCHEMA", "information_schema")
DATA_ENGINE_SUFFIX = "MergeTree"
THREADS = 1  # one table at a time: a wide table needs most of the memory cap
SETTINGS = {"max_execution_time": 0, "enable_http_compression": 1, "wait_end_of_query": 1,
            "max_threads": 1, "max_block_size": 8192, "preferred_block_size_bytes": 16 << 20}


def _session():
    import requests
    from airflow.hooks.base import BaseHook

    conn = BaseHook.get_connection("clickhouse_default")
    s = requests.Session()
    s.auth = (conn.login, conn.password)
    return s, f"http://{conn.host}:{conn.port or 8123}/"


def _q(s, url, sql: str, **extra) -> str:
    r = s.post(url, params={**SETTINGS, **extra}, data=sql.encode(), timeout=None)
    if r.status_code != 200:
        raise RuntimeError(f"ClickHouse {r.status_code}: {r.text[:800]}")
    return r.text


def _json(s, url, sql: str) -> list[dict]:
    return json.loads(_q(s, url, sql + " FORMAT JSON"))["data"]


def _file(db: str, table: str) -> str:
    return os.path.join(DUMP_DIR, f"{db}.{table}.native.zst")


@task
def dump() -> dict:
    s, url = _session()
    os.makedirs(DUMP_DIR, exist_ok=True)
    tables = _json(s, url, f"""
        SELECT database, name, engine, create_table_query, toUInt64(total_bytes) AS bytes
        FROM system.tables WHERE database NOT IN {SKIP_DATABASES} AND NOT is_temporary ORDER BY database, name""")
    data = [t for t in tables if t["engine"].endswith(DATA_ENGINE_SUFFIX)]
    need = int(sum(int(t["bytes"]) for t in data) * 1.5)
    free = shutil.disk_usage(DUMP_DIR).free
    log.info("tables %d (with rows %d), on disk %.1f GiB, free here %.1f GiB",
             len(tables), len(data), need / 1.5 / 2**30, free / 2**30)
    if free < need:
        raise RuntimeError(f"not enough disk in {DUMP_DIR}: need ~{need / 2**30:.1f} GiB, have {free / 2**30:.1f}")

    databases = [r["name"] for r in
                 _json(s, url, f"SELECT name FROM system.databases WHERE name NOT IN {SKIP_DATABASES}")]
    create_db = {db: _q(s, url, f"SHOW CREATE DATABASE `{db}` FORMAT TSVRaw").strip() for db in databases}
    access = [line for line in _q(s, url, "SHOW ACCESS FORMAT TSVRaw").splitlines() if line.strip()]

    def verify(db: str, name: str, encoding: str) -> int:
        """Rows in the dump file, counted by ClickHouse parsing all of it into a null table (a stream cut
        by an error mid-way does not parse)."""
        cols = _json(s, url, f"SELECT name, type FROM system.columns WHERE database = '{db}' AND table = '{name}' "
                             "ORDER BY position")
        structure = ", ".join(f"`{c['name']}` {c['type']}" for c in cols).replace("'", "\\'")
        sql = f"INSERT INTO FUNCTION null('{structure}') SELECT * FROM input('{structure}') FORMAT Native"
        with open(_file(db, name), "rb") as fh:
            r = s.post(url, params={**SETTINGS, "query": sql},
                       headers={"Content-Encoding": encoding} if encoding else {}, data=fh, timeout=None)
        if r.status_code != 200:
            raise RuntimeError(f"{db}.{name}: dump file does not parse: {r.text[:300]}")
        return int(json.loads(r.headers["X-ClickHouse-Summary"])["written_rows"])

    def one(t: dict) -> tuple[str, int, int, str]:
        db, name = t["database"], t["name"]
        done = _file(db, name) + ".done.json"
        if os.path.exists(done):  # resume: dumped and verified by an earlier run
            with open(done, encoding="utf-8") as fh:
                d = json.load(fh)
            return f"{db}.{name}", d["rows"], d["size"], d["encoding"]
        for attempt in range(1, 4):
            try:
                rows = int(_q(s, url, f"SELECT count() FROM `{db}`.`{name}`").strip())
                t0 = time.monotonic()
                with s.post(url, params={**SETTINGS, "wait_end_of_query": 0,
                                         "query": f"SELECT * FROM `{db}`.`{name}` FORMAT Native"},
                            headers={"Accept-Encoding": "zstd"}, stream=True, timeout=None) as r:
                    if r.status_code != 200:
                        raise RuntimeError(f"{db}.{name}: ClickHouse {r.status_code}: {r.text[:500]}")
                    encoding = r.headers.get("Content-Encoding", "")
                    with open(_file(db, name), "wb") as fh:
                        shutil.copyfileobj(r.raw, fh, 8 << 20)  # raw: kept compressed as ClickHouse sent it
                checked = verify(db, name, encoding)
                if checked != rows:
                    raise RuntimeError(f"{db}.{name}: dump has {checked} rows, table {rows}")
                break
            except RuntimeError as err:
                if attempt == 3:
                    raise
                log.warning("%s.%s: attempt %d failed (%s); retrying in 30 s", db, name, attempt, str(err)[:200])
                time.sleep(30)
        size = os.path.getsize(_file(db, name))
        with open(done, "w", encoding="utf-8") as fh:
            json.dump({"rows": rows, "size": size, "encoding": encoding}, fh)
        log.info("%s.%s: %d rows, %.1f MiB, %.0f s, verified", db, name, rows, size / 2**20, time.monotonic() - t0)
        return f"{db}.{name}", rows, size, encoding

    with ThreadPoolExecutor(THREADS) as pool:
        results = list(pool.map(one, data))
    manifest = {
        "created": pendulum.now("UTC").to_iso8601_string(),
        "databases": create_db,
        "access": access,
        "tables": [{k: t[k] for k in ("database", "name", "engine", "create_table_query")} for t in tables],
        "rows": {key: rows for key, rows, _, _ in results},
        "encoding": {key: enc for key, _, _, enc in results},
    }
    with open(os.path.join(DUMP_DIR, "manifest.json"), "w", encoding="utf-8") as fh:
        json.dump(manifest, fh)
    total = sum(size for _, _, size, _ in results)
    log.info("content encodings: %s", sorted(set(manifest["encoding"].values())))
    log.info("dump complete: %d tables, %d rows, %.2f GiB in %s", len(results),
             sum(manifest["rows"].values()), total / 2**30, DUMP_DIR)
    return {"tables": len(results), "rows": sum(manifest["rows"].values()), "gib": round(total / 2**30, 2)}


@task
def restore() -> dict:
    s, url = _session()
    with open(os.path.join(DUMP_DIR, "manifest.json"), encoding="utf-8") as fh:
        manifest = json.load(fh)
    existing = {r["key"] for r in _json(s, url, "SELECT concat(database, '.', name) AS key FROM system.tables "
                                                f"WHERE database NOT IN {SKIP_DATABASES}")}
    loaded = set(manifest["rows"]) <= existing  # resume: an earlier run created and loaded every table
    if existing & set(manifest["rows"]) and not loaded:
        raise RuntimeError("ClickHouse has some of the dump's tables; restore expects an empty server")

    for stmt in manifest["databases"].values():
        _q(s, url, stmt.replace("CREATE DATABASE", "CREATE DATABASE IF NOT EXISTS", 1))

    def run_all(statements: list[str]) -> list[str]:
        failed = []
        for stmt in statements:
            try:
                _q(s, url, stmt)
            except RuntimeError:
                failed.append(stmt)
        return failed

    access_failed = run_all(manifest["access"])
    log.info("access: %d statements, %d not applied yet", len(manifest["access"]), len(access_failed))

    tables = manifest["tables"]
    plain = [t for t in tables if t["engine"] not in ("View", "MaterializedView")]
    if not loaded:
        for t in plain:
            _q(s, url, t["create_table_query"])

    def load(key: str) -> None:
        db, name = key.split(".", 1)
        t0 = time.monotonic()
        encoding = manifest["encoding"].get(key, "")
        headers = {"Content-Encoding": encoding} if encoding else {}
        with open(_file(db, name), "rb") as fh:
            r = s.post(url, params={**SETTINGS, "query": f"INSERT INTO `{db}`.`{name}` FORMAT Native"},
                       headers=headers, data=fh, timeout=None)
        if r.status_code != 200:
            raise RuntimeError(f"{key}: ClickHouse {r.status_code}: {r.text[:500]}")
        log.info("%s: loaded in %.0f s", key, time.monotonic() - t0)

    if not loaded:
        with ThreadPoolExecutor(THREADS) as pool:
            list(pool.map(load, manifest["rows"]))

    engines = {f"{t['database']}.{t['name']}": t["engine"] for t in tables}
    merged = 0
    mismatch = {}  # before the views: a refreshable view refreshes once when created
    for key, rows in manifest["rows"].items():
        db, name = key.split(".", 1)
        now = int(_q(s, url, f"SELECT count() FROM `{db}`.`{name}`").strip())
        # ReplacingMergeTree merges away superseded versions after the load: fewer rows is expected there
        replacing = engines[key] == "ReplacingMergeTree"
        if now != rows and not (replacing and now <= rows):
            mismatch[key] = (rows, now)
        elif now != rows:
            merged += rows - now
    if mismatch:
        raise RuntimeError(f"row counts differ (dump, now): {mismatch}")
    log.info("row counts match (%d superseded versions already merged away in ReplacingMergeTree tables)", merged)

    for kind in ("View", "MaterializedView"):  # retry passes: a view may read another view
        pending = [t["create_table_query"] for t in tables if t["engine"] == kind]
        while pending:
            failed = run_all(pending)
            if len(failed) == len(pending):
                raise RuntimeError(f"{len(failed)} {kind} statements fail, e.g.: {failed[0][:300]}")
            pending = failed
        log.info("%s: %d created", kind, sum(t["engine"] == kind for t in tables))

    still = run_all(access_failed)
    log.info("access: %d statements not applied (entities from users.xml already exist)", len(still))

    log.info("restore complete: %d tables, %d rows, counts match",
             len(manifest["rows"]), sum(manifest["rows"].values()))
    return {"tables": len(manifest["rows"]), "rows": sum(manifest["rows"].values()), "access_skipped": len(still)}


@dag(dag_id="clickhouse_dump", schedule=None, start_date=pendulum.datetime(2026, 12, 1, tz="UTC"),
     catchup=False, tags=["clickhouse", "maintenance"], max_active_runs=1)
def clickhouse_dump():
    dump()


@dag(dag_id="clickhouse_restore", schedule=None, start_date=pendulum.datetime(2026, 12, 1, tz="UTC"),
     catchup=False, tags=["clickhouse", "maintenance"], max_active_runs=1)
def clickhouse_restore():
    restore()


clickhouse_dump()
clickhouse_restore()
