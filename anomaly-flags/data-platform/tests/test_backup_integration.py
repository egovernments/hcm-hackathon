"""Backup/restore drill against a DISPOSABLE PostgreSQL 15.17 container (`niramaya-backup-test-db`, 127.0.0.1:55435, tmpfs, no
volumes). FABRICATED data only. Never touches the persistent database: the only container name these tests will talk to is
`niramaya-backup-test-db`. SKIPPED unless:
    NIRAMAYA_BACKUP_TEST_CONTAINER=niramaya-backup-test-db   BACKUP_TEST_PG_PASSWORD=<from the backup-test env file>
    NIRAMAYA_DOCKER_CMD="wsl -d Ubuntu-Docker -e docker"      (or `docker`)
"""
import json
import os
import shutil
import subprocess
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from backup import manifest
from backup.backup import BackupFailed, create_backup
from backup.cli import main as cli_main
from backup.restore import RestoreFailed, restore_backup
from backup.runner import DockerRunner, RunnerError
from backup.safety import Refused

ALLOWED_CONTAINER = "niramaya-backup-test-db"
CONTAINER = os.environ.get("NIRAMAYA_BACKUP_TEST_CONTAINER")
ENABLED = CONTAINER == ALLOWED_CONTAINER and bool(os.environ.get("BACKUP_TEST_PG_PASSWORD"))
pytestmark = pytest.mark.skipif(not ENABLED, reason="no disposable backup-test container configured (see module docstring)")
REPO = Path(__file__).resolve().parents[3]


def runner() -> DockerRunner:
    assert CONTAINER == ALLOWED_CONTAINER          # hard guard: no other container name can ever reach DockerRunner here
    return DockerRunner(CONTAINER, "postgres", "BACKUP_TEST_PG_PASSWORD")


R = None


def sql(db, text):
    global R
    R = R or runner()
    return R.sql(db, text)


ROLES_SQL = """
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anomaly_admin') THEN CREATE ROLE anomaly_admin LOGIN SUPERUSER; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anomaly_loader') THEN
    CREATE ROLE anomaly_loader LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 4; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anomaly_engine') THEN
    CREATE ROLE anomaly_engine LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 10; END IF;
END $$;
"""

POPULATE = """
SET ROLE anomaly_admin;
CREATE SCHEMA IF NOT EXISTS meta; CREATE SCHEMA IF NOT EXISTS src; CREATE SCHEMA IF NOT EXISTS app;
REVOKE ALL ON SCHEMA public FROM PUBLIC; REVOKE ALL ON SCHEMA meta, src, app FROM PUBLIC;
CREATE TABLE meta.schema_migrations (version text PRIMARY KEY, description text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now());
INSERT INTO meta.schema_migrations (version, description) VALUES ('V001','roles'),('V002','src'),('V003','grants'),('V004','loader');
CREATE TABLE src.import_batch (batch_id uuid PRIMARY KEY, status text NOT NULL CHECK (status IN ('RUNNING','COMPLETE')));
CREATE TABLE src.project_task (id text PRIMARY KEY, projectid text, status text, details jsonb NOT NULL DEFAULT '{}'::jsonb,
  _batch_id uuid NOT NULL REFERENCES src.import_batch(batch_id), CONSTRAINT status_ok CHECK (status <> ''));
CREATE TABLE app.flags (id bigserial PRIMARY KEY, rule text NOT NULL, task_id text NOT NULL UNIQUE, severity int NOT NULL);
CREATE TABLE app.audit (id serial PRIMARY KEY, flag_id bigint NOT NULL REFERENCES app.flags(id), note text);
INSERT INTO src.import_batch SELECT gen_random_uuid(), 'COMPLETE' FROM generate_series(1, 2);
INSERT INTO src.project_task (id, projectid, status, details, _batch_id)
  SELECT 'FAKE-TASK-' || g, 'FAKE-PROJECT-1', 'DELIVERED', jsonb_build_object('cycleIndex', g % 3), (SELECT batch_id FROM src.import_batch LIMIT 1)
  FROM generate_series(1, 120) g;
INSERT INTO app.flags (rule, task_id, severity) SELECT 'FAKE_RULE', 'FAKE-TASK-' || g, g % 5 FROM generate_series(1, 30) g;
INSERT INTO app.audit (flag_id, note) SELECT id, 'fabricated note' FROM app.flags WHERE id <= 10;
SELECT setval('app.flags_id_seq', 500); SELECT nextval('app.audit_id_seq');
GRANT USAGE ON SCHEMA src TO anomaly_loader, anomaly_engine; GRANT USAGE ON SCHEMA app TO anomaly_engine;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON ALL TABLES IN SCHEMA src TO anomaly_loader;
GRANT SELECT ON ALL TABLES IN SCHEMA src TO anomaly_engine;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA app TO anomaly_engine;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA app TO anomaly_engine;
"""
MINIMAL = """
SET ROLE anomaly_admin;
CREATE SCHEMA meta; CREATE SCHEMA src; CREATE SCHEMA app;
REVOKE ALL ON SCHEMA public FROM PUBLIC; REVOKE ALL ON SCHEMA meta, src, app FROM PUBLIC;
CREATE TABLE meta.schema_migrations (version text PRIMARY KEY, description text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now());
INSERT INTO meta.schema_migrations (version, description) VALUES ('V001','roles'),('V002','src'),('V003','grants');
GRANT USAGE ON SCHEMA src TO anomaly_loader, anomaly_engine; GRANT USAGE ON SCHEMA app TO anomaly_engine;
"""
DB_ACL = ("REVOKE ALL ON DATABASE {db} FROM PUBLIC; GRANT CONNECT ON DATABASE {db} TO anomaly_loader, anomaly_engine; "
          "GRANT TEMPORARY ON DATABASE {db} TO anomaly_loader;")


@pytest.fixture(scope="module", autouse=True)
def cluster():
    sql("postgres", ROLES_SQL)
    yield


@pytest.fixture
def dbs():
    made = []

    def source(populate=POPULATE, owner="anomaly_admin"):
        name = "fixture_" + uuid.uuid4().hex[:8]
        sql("postgres", f"CREATE DATABASE {name} OWNER {owner}")
        made.append(name)
        sql(name, populate)
        sql("postgres", DB_ACL.format(db=name))
        return name

    def target():
        name = "restore_" + uuid.uuid4().hex[:8]
        made.append(name)
        return name
    source.target = target
    yield source
    for n in made:
        try:
            sql("postgres", f"DROP DATABASE IF EXISTS {n}")
        except RunnerError:
            pass


@pytest.fixture
def dest(tmp_path):
    d = tmp_path / "bk"
    d.mkdir()
    return d


def backup(db, dest, when=None):
    return create_backup(runner(), db, dest, now=when or datetime.now(timezone.utc), allow_system_drive=True)


def exists(db):
    return sql("postgres", f"SELECT count(*) FROM pg_database WHERE datname = '{db}'").strip() == "1"


def digest(db, query):
    return sql(db, f"SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM ({query}) x").strip()


def privs(db, role, obj, p):
    return sql(db, f"SELECT has_table_privilege('{role}', '{obj}', '{p}')").strip()


# ------------------------------------------------------------------------------------------------ A. full cycle
def test_A_populated_database_backs_up_and_restores_identically(dbs, dest):
    src = dbs()
    res = backup(src, dest)
    m = manifest.load(Path(res["backup"]))
    assert m["included_schemas"] == ["app", "meta", "public", "src"] and m["postgres_version"].startswith("15.17")
    assert m["inventory"]["tables"] == {"app.audit": 10, "app.flags": 30, "meta.schema_migrations": 4, "src.import_batch": 2,
                                        "src.project_task": 120}
    tgt = dbs.target()
    out = restore_backup(runner(), res["backup"], tgt)
    assert out["status"] == "SUCCESS" and all(out["checks"].values())
    # independent comparison, aggregate hashes only (no rows printed)
    for q in ("SELECT * FROM src.project_task", "SELECT * FROM app.flags", "SELECT * FROM app.audit",
              "SELECT version, description FROM meta.schema_migrations", "SELECT batch_id, status FROM src.import_batch"):
        assert digest(src, q) == digest(tgt, q), q
    assert sql(tgt, "SELECT nextval('app.flags_id_seq')").strip() == "501"            # sequence state carried over
    assert sql(tgt, "SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'src.project_task'::regclass").strip() == "anomaly_admin"
    # grants survived: engine reads src and writes app, cannot write src; loader cannot see app
    assert privs(tgt, "anomaly_engine", "src.project_task", "SELECT") == "t"
    assert privs(tgt, "anomaly_engine", "src.project_task", "INSERT") == "f"
    assert privs(tgt, "anomaly_engine", "app.flags", "INSERT") == "t"
    assert privs(tgt, "anomaly_loader", "app.flags", "SELECT") == "f"
    assert sql(tgt, "SELECT has_database_privilege('anomaly_loader', current_database(), 'TEMPORARY')").strip() == "t"
    assert sql(tgt, "SELECT has_database_privilege('anomaly_engine', current_database(), 'TEMPORARY')").strip() == "f"
    # constraints still bite
    assert int(sql(tgt, "SELECT count(*) FROM pg_constraint WHERE conrelid = 'src.project_task'::regclass AND contype IN ('p','f','c')")) == 3


def test_A2_source_database_is_unchanged_by_backup_and_restore(dbs, dest):
    src = dbs()
    before = digest(src, "SELECT * FROM src.project_task")
    restore_backup(runner(), backup(src, dest)["backup"], dbs.target())
    assert digest(src, "SELECT * FROM src.project_task") == before
    assert sql(src, "SELECT nextval('app.flags_id_seq')").strip() == "501"


# ------------------------------------------------------------------------------------------------ B. minimal state
def test_B_current_style_database_with_no_application_tables_backs_up_and_restores(dbs, dest):
    src = dbs(MINIMAL)
    res = backup(src, dest)
    m = manifest.load(Path(res["backup"]))
    assert m["inventory"]["tables"] == {"meta.schema_migrations": 3} and m["inventory"]["migrations"] == ["V001", "V002", "V003"]
    tgt = dbs.target()
    out = restore_backup(runner(), res["backup"], tgt)
    assert out["status"] == "SUCCESS"
    assert sql(tgt, "SELECT string_agg(version, ',' ORDER BY version) FROM meta.schema_migrations").strip() == "V001,V002,V003"
    assert sql(tgt, "SELECT count(*) FROM pg_tables WHERE schemaname IN ('src','app')").strip() == "0"


# ------------------------------------------------------------------------------------------------ C. corruption
def test_C_corrupted_backup_is_refused_and_no_database_is_created(dbs, dest, tmp_path):
    src = dbs()
    res = backup(src, dest)
    copy = tmp_path / "copy"
    copy.mkdir()
    dump = copy / Path(res["backup"]).name
    shutil.copy(res["backup"], dump)
    shutil.copy(res["manifest"], manifest.manifest_path_for(dump))
    raw = bytearray(dump.read_bytes())
    raw[len(raw) // 2] ^= 0xFF
    dump.write_bytes(bytes(raw))
    tgt = dbs.target()
    with pytest.raises(Refused) as e:
        restore_backup(runner(), dump, tgt)
    assert e.value.code == "checksum_mismatch" and not exists(tgt)
    assert cli_main(["verify", "--backup", str(dump)]) == 2


# ------------------------------------------------------------------------------------------------ D. existing target
def test_D_existing_target_database_is_refused_and_left_untouched(dbs, dest):
    src = dbs()
    res = backup(src, dest)
    tgt = dbs.target()
    sql("postgres", f"CREATE DATABASE {tgt}")
    sql(tgt, "CREATE TABLE marker (v int); INSERT INTO marker VALUES (42);")
    with pytest.raises(Refused) as e:
        restore_backup(runner(), res["backup"], tgt)
    assert e.value.code == "target_database_exists"
    assert sql(tgt, "SELECT string_agg(v::text, ',') FROM marker").strip() == "42"
    assert sql(tgt, "SELECT count(*) FROM information_schema.schemata WHERE schema_name IN ('src','app','meta')").strip() == "0"


# ------------------------------------------------------------------------------------------------ E. invalid / wrong version
def forge(dest, name, payload, patch=None):
    dump = dest / name
    dump.write_bytes(payload)
    sha, size = manifest.sha256_file(dump)
    m = {"manifest_version": 1, "status": "SUCCESS", "backup_filename": name, "backup_timestamp_utc": "2026-12-22T10:00:00+00:00",
         "postgres_version": "15.17", "postgres_version_num": 150017, "database_name": "fixture_x", "backup_format": "custom",
         "size_bytes": size, "sha256": sha, "included_schemas": ["app", "meta", "src"], "backup_tool_version": "forged",
         "includes": {}, "inventory": {"roles": [], "database_owner": "anomaly_admin"}, "toc_entries": 1}
    m.update(patch or {})
    manifest.manifest_path_for(dump).write_text(json.dumps(m))
    return dump


def test_E_invalid_archives_and_wrong_versions_are_rejected_safely(dbs, dest):
    for name, payload in (("garbage_20261222T100000Z.dump", os.urandom(4096)),
                          ("plain_20261222T100001Z.dump", b"-- PostgreSQL database dump\nCREATE TABLE t (i int);\n" * 20),
                          ("empty_20261222T100002Z.dump", b"PGDMP")):
        tgt = dbs.target()
        with pytest.raises(Refused) as e:
            restore_backup(runner(), forge(dest, name, payload), tgt)
        assert e.value.code in ("archive_invalid", "archive_not_custom_format", "archive_header_incomplete"), (name, e.value.code)
        assert not exists(tgt)
    # a real archive whose manifest claims a different major version
    src = dbs()
    res = backup(src, dest)
    mp = Path(res["manifest"])
    m = json.loads(mp.read_text())
    m["postgres_version_num"], m["postgres_version"] = 140009, "14.9"
    mp.write_text(json.dumps(m))
    tgt = dbs.target()
    with pytest.raises(Refused) as e:
        restore_backup(runner(), res["backup"], tgt)
    assert e.value.code == "manifest_archive_version_mismatch" and not exists(tgt)


# ------------------------------------------------------------------------------------------------ F. missing manifest
def test_F_missing_manifest_refuses_before_touching_the_server(dbs, dest, monkeypatch):
    src = dbs()
    res = backup(src, dest)
    Path(res["manifest"]).unlink()
    monkeypatch.setattr(subprocess, "Popen", lambda *a, **k: pytest.fail("a docker command was started"))
    with pytest.raises(Refused) as e:
        restore_backup(runner(), res["backup"], dbs.target())
    assert e.value.code == "manifest_missing"


# ------------------------------------------------------------------------------------------------ G. overwrite
def test_G_existing_backup_name_is_not_overwritten(dbs, dest):
    src = dbs()
    when = datetime(2026, 12, 22, 12, 0, 0, tzinfo=timezone.utc)
    first = backup(src, dest, when)
    snapshot = {p.name: (p.stat().st_size, manifest.sha256_file(p)[0]) for p in dest.iterdir()}
    with pytest.raises(Refused) as e:
        backup(src, dest, when)
    assert e.value.code == "backup_already_exists"
    assert {p.name: (p.stat().st_size, manifest.sha256_file(p)[0]) for p in dest.iterdir()} == snapshot
    assert Path(first["backup"]).exists()
    backup(src, dest, when + timedelta(seconds=1))                      # a different second is a different name


# ------------------------------------------------------------------------------------------------ H. destination
def test_H_destinations_inside_the_repository_or_missing_fail_safely(dbs, tmp_path):
    src = dbs()
    for bad, code in ((REPO / "anomaly-flags", "destination_inside_repository"), (tmp_path / "missing", "destination_does_not_exist"),
                      (Path("relative"), "destination_not_absolute")):
        with pytest.raises(Refused) as e:
            create_backup(runner(), src, bad, allow_system_drive=True)
        assert e.value.code == code
    assert not (tmp_path / "missing").exists()
    assert not list((REPO / "anomaly-flags").rglob("*.dump"))


# ------------------------------------------------------------------------------------------------ I. failures
def test_I_backup_of_a_nonexistent_database_fails_without_artifacts(dest):
    with pytest.raises(BackupFailed):
        backup("fixture_does_not_exist", dest)
    names = [p.name for p in dest.iterdir()]
    assert len(names) == 1 and names[0].endswith(".failed.json") and not any(n.endswith((".dump", ".partial")) for n in names)


def test_I_real_pg_restore_failure_is_reported_cleaned_up_and_does_not_log_secrets(dbs, dest, caplog, capsys):
    sql("postgres", "DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='drill_fn_owner') THEN CREATE ROLE drill_fn_owner; END IF; END $$;")
    src = dbs(POPULATE + "CREATE FUNCTION app.fabricated_fn() RETURNS int LANGUAGE sql AS 'SELECT 1'; "
                         "ALTER FUNCTION app.fabricated_fn() OWNER TO drill_fn_owner;")
    res = backup(src, dest)
    sql("postgres", f"DROP DATABASE {src}")
    sql("postgres", "DROP ROLE drill_fn_owner")                       # the archive now references a role that no longer exists
    tgt = dbs.target()
    before = sql("postgres", "SELECT string_agg(datname, ',' ORDER BY datname) FROM pg_database WHERE NOT datistemplate").strip()
    with pytest.raises(RestoreFailed) as e:
        restore_backup(runner(), res["backup"], tgt)
    assert e.value.code == "pg_restore_failed"
    assert not exists(tgt)                                             # the database this run created was removed again
    assert sql("postgres", "SELECT string_agg(datname, ',' ORDER BY datname) FROM pg_database WHERE NOT datistemplate").strip() == before
    secret = os.environ["BACKUP_TEST_PG_PASSWORD"]
    cap = capsys.readouterr()
    blob = caplog.text + cap.out + cap.err + str(e.value) + repr(e.value.checks)
    assert secret not in blob and "drill_fn_owner" not in blob and "fabricated_fn" not in blob


def test_I_cli_end_to_end_prints_codes_only_and_exit_codes(dbs, dest, capsys):
    src = dbs()
    secret = os.environ["BACKUP_TEST_PG_PASSWORD"]
    argv = ["backup", "--container", CONTAINER, "--db", src, "--user", "postgres", "--dest", str(dest), "--password-env",
            "BACKUP_TEST_PG_PASSWORD", "--allow-system-drive"]
    assert cli_main(argv) == 0
    out = json.loads(capsys.readouterr().out)
    assert out["status"] == "SUCCESS" and out["size_bytes"] > 0
    assert cli_main(["verify", "--backup", out["backup"]]) == 0
    tgt = dbs.target()
    assert cli_main(["restore", "--backup", out["backup"], "--container", CONTAINER, "--admin-user", "postgres", "--target-db", tgt,
                     "--password-env", "BACKUP_TEST_PG_PASSWORD"]) == 0
    res = json.loads(capsys.readouterr().out.splitlines()[-1])
    assert res["status"] == "SUCCESS"
    assert cli_main(["restore", "--backup", out["backup"], "--container", CONTAINER, "--admin-user", "postgres",
                     "--target-db", tgt, "--password-env", "BACKUP_TEST_PG_PASSWORD"]) == 2          # target now exists
    captured = capsys.readouterr()
    assert secret not in captured.out + captured.err and json.loads(captured.err)["code"] == "target_database_exists"


def test_protected_targets_are_refused_without_starting_any_docker_command(dbs, dest, monkeypatch):
    src = dbs()
    res = backup(src, dest)
    monkeypatch.setattr(subprocess, "Popen", lambda *a, **k: pytest.fail("a docker command was started"))
    for container, db, code in (("niramaya-anomaly-db", "restore_x", "target_is_protected_container"),
                                (CONTAINER, "anomaly", "target_is_protected_database")):
        r = DockerRunner(container, "postgres", "BACKUP_TEST_PG_PASSWORD")
        with pytest.raises(Refused) as e:
            restore_backup(r, res["backup"], db)
        assert e.value.code == code
