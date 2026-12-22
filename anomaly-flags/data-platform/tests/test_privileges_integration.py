"""Database integration/permission tests. SKIPPED unless a DISPOSABLE PostgreSQL 15 superuser is provided:

    NIRAMAYA_TEST_PG_URL=postgresql://postgres@127.0.0.1:55434/postgres   (password via PGPASSWORD in the environment)
    Only the dedicated test instance (docker-compose.test.yml, port 55434) is accepted; tests/pg_test_guard.py refuses
    the persistent database (port 55433 / database "anomaly") and every other target.
    NIRAMAYA_TEST_PG_DISPOSABLE=yes        (you confirm this server may get roles anomaly_admin/loader/engine created)

It creates a throwaway database, applies the migrations as anomaly_admin and proves privileges by running statements under
SET ROLE. Uses the psql client only. NEVER point it at the HCM source or at any project database.
STATUS: written in Stage 1 but NOT YET EXECUTED against a real server (none was available). Treat as unverified.
"""
import os
import re
import shutil
import subprocess
import uuid
from pathlib import Path

import pytest

from pg_test_guard import assert_disposable_target

URL = os.environ.get("NIRAMAYA_TEST_PG_URL")
OK = os.environ.get("NIRAMAYA_TEST_PG_DISPOSABLE") == "yes"
pytestmark = pytest.mark.skipif(
    not (URL and OK and shutil.which("psql")),
    reason="no disposable PostgreSQL test instance configured (NIRAMAYA_TEST_PG_URL + NIRAMAYA_TEST_PG_DISPOSABLE=yes + psql)",
)
SQL = Path(__file__).resolve().parent.parent / "sql"


def psql(db, sql, role=None):
    target = re.sub(r"/[^/]*$", f"/{db}", URL)
    assert_disposable_target(target)   # refuses the persistent DB (port 55433 / database 'anomaly') and anything not 127.0.0.1:55434
    pre = f"SET ROLE {role};\n" if role else ""
    return subprocess.run(["psql", target, "-v", "ON_ERROR_STOP=1", "-X", "-q", "-A", "-t"], input=pre + sql, text=True,
                          capture_output=True)


@pytest.fixture(scope="module")
def db():
    assert_disposable_target(URL)      # fail loudly (not skip) if someone points the tests at the persistent database
    name = "niramaya_test_" + uuid.uuid4().hex[:8]
    assert psql("postgres", f"CREATE DATABASE {name};").returncode == 0
    assert psql(name, "DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anomaly_admin') THEN "
                      "CREATE ROLE anomaly_admin SUPERUSER; END IF; END $$;").returncode == 0
    for f in sorted(SQL.glob("V[0-9][0-9][0-9]__*.sql")):
        r = psql(name, f.read_text(encoding="utf-8"), role="anomaly_admin")
        assert r.returncode == 0, (f.name, r.stderr[:500])
    yield name
    psql("postgres", f"DROP DATABASE IF EXISTS {name};")


def denied(db, role, sql):
    r = psql(db, sql, role=role)
    return r.returncode != 0 and "permission denied" in r.stderr


BATCH = "INSERT INTO src.import_batch(batch_id) VALUES (gen_random_uuid());"


def test_migrations_are_idempotent(db):
    for f in sorted(SQL.glob("V[0-9][0-9][0-9]__*.sql")):
        assert psql(db, f.read_text(encoding="utf-8"), role="anomaly_admin").returncode == 0


def test_roles_are_not_privileged(db):
    r = psql(db, "SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls FROM pg_roles "
                 "WHERE rolname IN ('anomaly_loader','anomaly_engine') ORDER BY 1;")
    assert r.stdout.split() == ["anomaly_engine|f|f|f|f|f", "anomaly_loader|f|f|f|f|f"]


def test_loader_can_write_src_but_not_app_or_meta_or_create(db):
    assert psql(db, BATCH, role="anomaly_loader").returncode == 0
    psql(db, "CREATE TABLE app.t_probe(i int);", role="anomaly_admin")
    assert denied(db, "anomaly_loader", "INSERT INTO app.t_probe VALUES (1);")
    assert denied(db, "anomaly_loader", "SELECT * FROM app.t_probe;")
    assert denied(db, "anomaly_loader", "SELECT * FROM meta.schema_migrations;")
    assert denied(db, "anomaly_loader", "CREATE TABLE src.hack(i int);")
    assert denied(db, "anomaly_loader", "CREATE TABLE public.hack(i int);")


def test_engine_reads_src_writes_app_but_cannot_modify_src_or_create(db):
    psql(db, BATCH, role="anomaly_loader")
    assert psql(db, "SELECT count(*) FROM src.import_batch;", role="anomaly_engine").returncode == 0
    assert psql(db, "INSERT INTO app.t_probe VALUES (1); UPDATE app.t_probe SET i=2; DELETE FROM app.t_probe;",
                role="anomaly_engine").returncode == 0
    for stmt in (BATCH, "UPDATE src.import_batch SET note='x';", "DELETE FROM src.import_batch;", "TRUNCATE src.project_task;",
                 "CREATE TABLE app.hack(i int);", "CREATE TABLE src.hack(i int);", "CREATE TABLE public.hack(i int);",
                 "SELECT * FROM meta.schema_migrations;", "DROP TABLE src.project_task;"):
        assert denied(db, "anomaly_engine", stmt) or "must be owner" in psql(db, stmt, role="anomaly_engine").stderr, stmt


def test_future_tables_inherit_the_same_grants(db):
    psql(db, "CREATE TABLE src.t_future(i int); CREATE TABLE app.t_future(i int);", role="anomaly_admin")
    assert psql(db, "INSERT INTO src.t_future VALUES (1);", role="anomaly_loader").returncode == 0
    assert denied(db, "anomaly_engine", "INSERT INTO src.t_future VALUES (1);")
    assert psql(db, "INSERT INTO app.t_future VALUES (1);", role="anomaly_engine").returncode == 0
    assert denied(db, "anomaly_loader", "INSERT INTO app.t_future VALUES (1);")
