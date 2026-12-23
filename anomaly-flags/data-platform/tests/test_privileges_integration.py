"""Database integration/permission tests. SKIPPED unless a DISPOSABLE PostgreSQL 15 superuser is provided:

    NIRAMAYA_TEST_PG_URL=postgresql://postgres@127.0.0.1:55434/postgres   (password via PGPASSWORD in the environment)
    Only the dedicated test instance (docker-compose.test.yml, port 55434) is accepted; tests/pg_test_guard.py refuses
    the persistent database (port 55433 / database "anomaly") and every other target.
    NIRAMAYA_TEST_PG_DISPOSABLE=yes        (you confirm this server may get roles anomaly_admin/loader/engine created)

It creates a throwaway database, applies the migrations as anomaly_admin and proves privileges by running statements under
SET ROLE. Uses the psql client only. NEVER point it at the HCM source or at any project database.
STATUS: executed against a disposable PostgreSQL 15.17 in the integration stage (see the stage reports); skipped without one.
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


# ----------------------------------------------------------------------------------------------- migrations respect the ledger
# There is deliberately no automatic runner: the runbook applies each version once, as anomaly_admin, in order, and only the versions
# missing from meta.schema_migrations. Some versions are NOT replayable once a later one has run (V004 drops the columns that V002
# indexes), so "idempotent" can only mean: the PROCESS (apply what the ledger says is pending) is, not every file in isolation.
def migration_files():
    return sorted(SQL.glob("V[0-9][0-9][0-9]__*.sql"))


def new_empty_database():
    name = "niramaya_test_" + uuid.uuid4().hex[:8]
    assert psql("postgres", f"CREATE DATABASE {name};").returncode == 0
    assert psql(name, "DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anomaly_admin') THEN "
                      "CREATE ROLE anomaly_admin SUPERUSER; END IF; END $$;").returncode == 0
    return name


def run_documented(db, text):
    """The runbook invocation: the file on stdin (`-f -`), ON_ERROR_STOP and --single-transaction (as anomaly_admin via SET ROLE)."""
    return subprocess.run(["psql", re.sub(r"/[^/]*$", f"/{db}", URL), "-v", "ON_ERROR_STOP=1", "-X", "-q", "-A", "-t",
                           "--single-transaction", "-c", "SET ROLE anomaly_admin;", "-f", "-"],
                          input=text, text=True, encoding="utf-8", capture_output=True)


def ledger(db):
    has = psql(db, "SELECT to_regclass('meta.schema_migrations') IS NOT NULL;")
    assert has.returncode == 0, has.stderr
    if has.stdout.strip() != "t":
        return set()
    r = psql(db, "SELECT version FROM meta.schema_migrations;")
    assert r.returncode == 0, r.stderr
    return set(r.stdout.split())


def apply_pending(db):
    """What the runbook does: apply, in order, exactly the versions the ledger does not list. Returns the versions applied."""
    done, ran = ledger(db), []
    for f in migration_files():
        v = f.name[:4]
        if v in done:
            continue
        r = run_documented(db, f.read_text(encoding="utf-8"))
        assert r.returncode == 0, (v, r.stderr[:300])
        ran.append(v)
    return ran


def schema_state(db):
    """Columns, indexes and the ledger WITH its description and timestamps: a re-applied migration would change at least one of them."""
    r = psql(db, "SELECT table_schema||'.'||table_name||'.'||column_name||':'||data_type FROM information_schema.columns "
                 "WHERE table_schema IN ('src','app','meta') UNION ALL SELECT indexdef FROM pg_indexes WHERE schemaname IN ('src','app','meta') "
                 "UNION ALL SELECT version||'@'||description||'@'||applied_at::text||'@'||applied_by FROM meta.schema_migrations ORDER BY 1;")
    assert r.returncode == 0, r.stderr
    return r.stdout


def test_the_migration_process_applies_nothing_when_the_ledger_is_complete(db):
    before = schema_state(db)
    assert ledger(db) == {f.name[:4] for f in migration_files()}
    assert apply_pending(db) == []                                    # already-applied migrations are not reapplied
    assert apply_pending(db) == []
    assert schema_state(db) == before                                 # including the ledger timestamps


def test_a_fresh_database_gets_every_version_exactly_once_and_a_rerun_changes_nothing():
    name = new_empty_database()
    try:
        assert ledger(name) == set()
        assert apply_pending(name) == [f.name[:4] for f in migration_files()]
        assert ledger(name) == {f.name[:4] for f in migration_files()}
        after = schema_state(name)
        assert apply_pending(name) == [] and schema_state(name) == after
    finally:
        psql("postgres", f"DROP DATABASE IF EXISTS {name};")


def test_a_database_migrated_up_to_v003_gets_only_v004_and_keeps_its_data():
    name = new_empty_database()
    try:
        for f in migration_files()[:3]:
            r = psql(name, f.read_text(encoding="utf-8"), role="anomaly_admin")
            assert r.returncode == 0, r.stderr[:300]
        assert psql(name, "INSERT INTO src.import_batch(batch_id) VALUES (gen_random_uuid()); "
                          "INSERT INTO src.project(id,_batch_id) SELECT 'P-1', batch_id FROM src.import_batch;", role="anomaly_admin").returncode == 0
        assert ledger(name) == {"V001", "V002", "V003"}
        assert apply_pending(name) == ["V004"]
        assert apply_pending(name) == []
        assert psql(name, "SELECT id FROM src.project;").stdout.split() == ["P-1"]
    finally:
        psql("postgres", f"DROP DATABASE IF EXISTS {name};")


def test_only_the_replayable_versions_are_safe_to_run_again_and_v002_after_v004_is_why_the_ledger_matters(db):
    before = schema_state(db)
    files = {f.name[:4]: f for f in migration_files()}
    for v in ("V001", "V003", "V004"):                                # these are genuinely idempotent
        r = psql(db, files[v].read_text(encoding="utf-8"), role="anomaly_admin")
        assert r.returncode == 0, (v, r.stderr[:300])
    assert schema_state(db) == before
    # replaying V002 after V004 fails (its index needs the dropped column); run WITHOUT a transaction it would first re-create the
    # dropped src.address table -- so: never replay an applied version, and always use the single-transaction invocation
    r = run_documented(db, files["V002"].read_text(encoding="utf-8"))
    assert r.returncode != 0 and "beneficiaryid" in r.stderr
    assert schema_state(db) == before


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
