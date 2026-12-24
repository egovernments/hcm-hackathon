"""Support for tests that run the REAL extraction code (psql subprocess, TLS, COPY) against a DISPOSABLE PostgreSQL that plays the
role of the HCM source. Nothing here can reach the persistent database, the organiser's database or any shared service:

* the source instance is addressed ONLY as 127.0.0.1:55437 (guarded below; the destination instance 127.0.0.1:55434 and the
  persistent database 127.0.0.1:55433 are refused here, so a source test can never be pointed at them by mistake);
* the schema is FABRICATED (generated from allowlist.yml, plus decoy personal-data columns/tables the extractor must never read);
* every value is fabricated (loader_fixtures). No real credential file is read: the throwaway password comes from PGPASSWORD.
Gate: NIRAMAYA_TEST_SRC_PG_URL=postgresql://postgres@127.0.0.1:55437/postgres, NIRAMAYA_TEST_PG_DISPOSABLE=yes, PGPASSWORD, psql."""
from __future__ import annotations

import json
import os
import re
import secrets
import shutil
import subprocess
import uuid
from typing import Mapping
from urllib.parse import unquote, urlsplit

import loader_fixtures as fx
from extract import allowlist as al
from pg_test_guard import LOOPBACK, PERSISTENT_DB, UnsafeTarget

SRC_PORT = 55437
SRC_URL = os.environ.get("NIRAMAYA_TEST_SRC_PG_URL")
SRC_ENABLED = bool(SRC_URL and os.environ.get("NIRAMAYA_TEST_PG_DISPOSABLE") == "yes" and os.environ.get("PGPASSWORD")
                   and shutil.which("psql"))
SRC_SKIP = "no disposable source PostgreSQL configured (NIRAMAYA_TEST_SRC_PG_URL + NIRAMAYA_TEST_PG_DISPOSABLE=yes + PGPASSWORD + psql)"


def reader_for(db: str) -> str:
    return "rd_" + db            # one read-only login per fabricated source database (roles are cluster-wide)


def assert_disposable_source(url: str | None, env: Mapping[str, str] | None = None) -> None:
    env = os.environ if env is None else env
    if not url:
        raise UnsafeTarget("no source URL given")
    try:
        u = urlsplit(url)
        port = u.port
    except ValueError:
        raise UnsafeTarget("unparseable URL") from None
    if u.scheme not in ("postgresql", "postgres") or u.query or u.fragment or u.password:
        raise UnsafeTarget("plain postgresql:// URL without query, fragment or password required")
    if env.get("PGSERVICE") or env.get("PGSERVICEFILE"):
        raise UnsafeTarget("PGSERVICE must not be set")
    if (u.hostname or "").lower() not in LOOPBACK:
        raise UnsafeTarget("loopback host required")
    if unquote(u.path.lstrip("/")).strip().lower() == PERSISTENT_DB:
        raise UnsafeTarget("refusing database 'anomaly'")
    if port != SRC_PORT:
        raise UnsafeTarget(f"only the disposable SOURCE instance on port {SRC_PORT} is allowed here (got {port})")


def _target(db: str) -> str:
    t = re.sub(r"/[^/]*$", f"/{db}", SRC_URL)
    assert_disposable_source(t)
    return t


def sql(db: str, text: str, check: bool = True) -> list[str]:
    """Run SQL on the disposable source as the admin. Input is sent as BYTES (no newline translation on Windows)."""
    env = {**os.environ, "PGCLIENTENCODING": "UTF8"}
    r = subprocess.run(["psql", _target(db), "-v", "ON_ERROR_STOP=1", "-X", "-q", "-A", "-t"], input=text.encode("utf-8"),
                       capture_output=True, env=env)
    if check:
        assert r.returncode == 0, r.stderr.decode("utf-8", "replace")[:400]
    return [l for l in r.stdout.decode("utf-8", "replace").splitlines() if l != ""] if check else [r.returncode, r.stderr.decode("utf-8", "replace")]


# ------------------------------------------------------------------------------------------------ literals (ASCII only)
_PLAIN = re.compile(r"^[A-Za-z0-9 _.,:;()\-]*$")


def lit(v) -> str:
    """SQL literal using ONLY printable ASCII, so control characters, CR/LF, quotes, backslashes and non-ASCII text arrive intact
    whatever the console/newline handling of the host (psql on Windows reads stdin in text mode)."""
    if v is None:
        return "NULL"
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, (int, float)):
        return repr(v)
    if isinstance(v, dict):
        return "'" + json.dumps(v, ensure_ascii=True).replace("'", "''") + "'::jsonb"
    s = str(v)
    if _PLAIN.match(s):
        return "'" + s + "'"
    return f"convert_from(decode('{s.encode('utf-8').hex()}', 'hex'), 'UTF8')"


# ------------------------------------------------------------------------------------------------ fabricated kb schema
_PG = {"text": "text", "bigint": "bigint", "integer": "integer", "boolean": "boolean", "double": "double precision"}
# columns that exist in a real source but are personal data: they are NOT in the allow-list and must never be read
DECOY_COLUMNS = {
    "project_staff": ["name text", "mobilenumber text", "emailid text"],
    "project_beneficiary": ["beneficiaryclientreferenceid text"],
    "project_task": ["addressid text", "latitude double precision", "longitude double precision"],
}
PHONE, EMAIL = "9999900000", "zqx.person@example.invalid"


def kb_schema_sql() -> str:
    allow = al.load()
    out = ["CREATE SCHEMA kb;"]
    for t in allow.tables.values():
        cols = [f"{c.name} {_PG[c.type]}" for c in t.columns] + [f"{j.column} jsonb" for j in t.json] + DECOY_COLUMNS.get(t.name, [])
        out.append(f"CREATE TABLE kb.{t.name} ({', '.join(cols)}, PRIMARY KEY ({t.pk}));")
    out.append("CREATE TABLE kb.address (id text PRIMARY KEY, latitude double precision, longitude double precision, locality text);")
    out.append("CREATE TABLE kb.individual (id text PRIMARY KEY, name text, mobilenumber text);")
    return "\n".join(out)


HOSTILE = ["tab\there", "line1\nline2", "cr\rcr", "crlf\r\nend", "back\\slash", "\\N", "\\.", "ends with backslash\\", "quote'dq\"",
           "ünï–✓ दिल 🙂", "", "NULL", "ctl\x01\x08\x0b\x0c\x7f", "  padded  ", "x" * 5000]
CTRL_Z_TEXT = "ctl-z\x1aend"      # U+001A: end-of-file for a Windows text-mode stdin; kept OUT of HOSTILE (see test_real_pipeline_e2e)
EDGE_WINDOW_END = fx.T0 + 7 * 86_400_000                         # the exclusive end used by the tests (2025-01-08 UTC)
SCOPE_P1 = dict(project_ids=(fx.P1,), from_ms=fx.T0, to_ms=EDGE_WINDOW_END)


def seed(db: str, base: dict[str, list[dict]], ctrl_z: bool = True) -> dict:
    """Insert fabricated rows (+ decoys, + out-of-scope rows) and return the expected in-scope counts for scope P1 / 2025-01-01..08."""
    d = {t: [dict(r) for r in rs] for t, rs in base.items()}
    task0 = d["project_task"][0]
    d["project"].append({**d["project"][0], "id": "PRJ-0003", "projecthierarchy": "PRJ-0003"})
    edge = {**task0, "id": "TASK-EDGE-FROM", "clientreferenceid": "CREF-EDGE", "projectbeneficiaryid": "PB-1", "createdtime": fx.T0}
    d["project_task"] += [
        edge,
        {**task0, "id": "TASK-OOS-PROJECT", "projectid": "PRJ-0003", "createdtime": fx.T0 + 5000},
        {**task0, "id": "TASK-OOS-EARLY", "createdtime": fx.T0 - 1},
        {**task0, "id": "TASK-OOS-LATE", "createdtime": EDGE_WINDOW_END},                 # to_ms is EXCLUSIVE
    ]
    for i, tid in enumerate(("TASK-EDGE-FROM", "TASK-OOS-PROJECT", "TASK-OOS-EARLY", "TASK-OOS-LATE")):
        d["task_resource"].append({**d["task_resource"][0], "id": f"RES-X{i}", "taskid": tid})
    for i, h in enumerate(HOSTILE):
        d["project_address"].append({"id": f"PA-H{i:02d}", "projectid": fx.P1, "boundary": h, "boundarytype": "VILLAGE"})
    if ctrl_z:
        d["project_address"].append({"id": "PA-CTLZ", "projectid": fx.P1, "boundary": CTRL_Z_TEXT, "boundarytype": "VILLAGE"})
    d["project_address"].append({"id": "PA-NULL", "projectid": fx.P1, "boundary": None, "boundarytype": None})
    d["project_address"].append({"id": "PA-OTHER", "projectid": "PRJ-0003", "boundary": "ELSEWHERE", "boundarytype": "VILLAGE"})
    stmts = []
    for table, rs in d.items():
        for r in rs:
            r = dict(r)
            if "details" in r:
                r["additionaldetails"] = r.pop("details")
            cols = list(r)
            stmts.append(f"INSERT INTO kb.{table} ({', '.join(cols)}) VALUES ({', '.join(lit(r[c]) for c in cols)});")
    stmts += [
        f"UPDATE kb.project_staff SET name={lit(fx.PERSON)}, mobilenumber={lit(PHONE)}, emailid={lit(EMAIL)};",
        f"UPDATE kb.project_beneficiary SET beneficiaryclientreferenceid='ZQXBCR-' || id;",
        f"UPDATE kb.project_task SET addressid={lit(fx.ADDRESS_ID)}, latitude={fx.COORDS[0]}, longitude={fx.COORDS[1]};",
        f"INSERT INTO kb.address VALUES ({lit(fx.ADDRESS_ID)}, {fx.COORDS[0]}, {fx.COORDS[1]}, {lit(fx.PERSON)});",
        f"INSERT INTO kb.individual VALUES ('IND-1', {lit(fx.PERSON)}, {lit(PHONE)});",
    ]
    sql(db, "\n".join(stmts))
    in_scope_tasks = [t for t in d["project_task"] if t["projectid"] == fx.P1 and fx.T0 <= t["createdtime"] < EDGE_WINDOW_END]
    ids = {t["id"] for t in in_scope_tasks}
    return {
        "project": 1,
        "project_address": sum(1 for a in d["project_address"] if a["projectid"] == fx.P1),
        "project_target": 1, "project_staff": 2, "project_beneficiary": 3,
        "project_task": len(in_scope_tasks),
        "task_resource": sum(1 for r in d["task_resource"] if r["taskid"] in ids),
    }


def make_source(base: dict[str, list[dict]] | None = None, ctrl_z: bool = True) -> tuple[str, str, dict]:
    """Create a fabricated source database and a read-only login role for it. Returns (db, reader_password, expected_counts)."""
    db = "kbtest_" + uuid.uuid4().hex[:8]
    sql("postgres", f"CREATE DATABASE {db};")
    sql(db, kb_schema_sql())
    pw = secrets.token_hex(16)                                    # deliberately different from the ambient admin password, so a leak of the ambient one would fail the login
    rd = reader_for(db)
    sql("postgres", f"CREATE ROLE {rd} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD {lit(pw)};")
    sql(db, f"GRANT CONNECT ON DATABASE {db} TO {rd}; GRANT USAGE ON SCHEMA kb TO {rd}; GRANT SELECT ON ALL TABLES IN SCHEMA kb TO {rd};")
    return db, pw, seed(db, base if base is not None else fx.rows(), ctrl_z)


def drop_source(db: str) -> None:
    sql(db, "SELECT 1;", check=False)
    sql("postgres", f"SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='{db}';", check=False)
    sql("postgres", f"DROP DATABASE IF EXISTS {db};", check=False)
    sql("postgres", f"DROP ROLE IF EXISTS {reader_for(db)};", check=False)


def src_env(db: str, pw: str, **over) -> dict[str, str]:
    host_port = urlsplit(SRC_URL)
    e = {"SRC_PGHOST": host_port.hostname, "SRC_PGPORT": str(host_port.port), "SRC_PGDATABASE": db, "SRC_PGUSER": reader_for(db),
         "SRC_PGPASSWORD": pw, "SRC_PGSSLMODE": "require"}
    e.update(over)
    return e
