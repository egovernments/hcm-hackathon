"""Backup/restore with the REAL bootstrap role configuration: the container is bootstrapped as POSTGRES_USER=anomaly_admin (so the
administrator has every role flag set, like the persistent database's) and the REAL migrations V001-V004 are applied unmodified.
Fabricated data only. Talks ONLY to `niramaya-restore-role-test-db` (127.0.0.1:55436, tmpfs). SKIPPED unless:
    NIRAMAYA_RESTORE_ROLE_TEST_CONTAINER=niramaya-restore-role-test-db   RESTORE_ROLE_TEST_PG_PASSWORD=<from its env file>
    NIRAMAYA_DOCKER_CMD="wsl -d Ubuntu-Docker -e docker"
(The stronger fresh-cluster rehearsal, destroy + recreate the cluster between backup and restore, is documented in the README.)
"""
import json
import os
import subprocess
import uuid
from pathlib import Path

import pytest

from backup import manifest
from backup.backup import create_backup
from backup.restore import restore_backup
from backup.runner import DockerRunner
from backup.safety import Refused

ALLOWED = "niramaya-restore-role-test-db"
CONTAINER = os.environ.get("NIRAMAYA_RESTORE_ROLE_TEST_CONTAINER")
ENABLED = CONTAINER == ALLOWED and bool(os.environ.get("RESTORE_ROLE_TEST_PG_PASSWORD"))
pytestmark = pytest.mark.skipif(not ENABLED, reason="no restore-role-test container configured (see module docstring)")
SQLDIR = Path(__file__).resolve().parent.parent / "sql"
MIGRATIONS = sorted(SQLDIR.glob("V[0-9][0-9][0-9]__*.sql"))
GRANTS_CHECK = Path(__file__).resolve().parent.parent / "scripts" / "verify_grants.sql"

FABRICATE = """
INSERT INTO src.import_batch (batch_id, status) SELECT gen_random_uuid(), 'COMPLETE' FROM generate_series(1, 2);
INSERT INTO src.project_task (id, projectid, status, createdby_pseudo, createdtime, details, _batch_id)
  SELECT 'FAKE-TASK-' || g, 'FAKE-PROJECT-1', 'DELIVERED', 'p1_fabricated' || (g % 7), 1735689600000 + g,
         jsonb_build_object('cycleIndex', g % 3), (SELECT batch_id FROM src.import_batch LIMIT 1) FROM generate_series(1, 90) g;
CREATE TABLE app.flags (id bigserial PRIMARY KEY, rule text NOT NULL, task_id text NOT NULL UNIQUE, severity int NOT NULL);
CREATE TABLE app.audit (id serial PRIMARY KEY, flag_id bigint NOT NULL REFERENCES app.flags(id), note text);
INSERT INTO app.flags (rule, task_id, severity) SELECT 'FAKE_RULE', 'FAKE-TASK-' || g, g % 5 FROM generate_series(1, 20) g;
INSERT INTO app.audit (flag_id, note) SELECT id, 'fabricated note' FROM app.flags WHERE id <= 6;
SELECT setval('app.flags_id_seq', 900);
"""


def runner():
    assert CONTAINER == ALLOWED
    return DockerRunner(CONTAINER, "anomaly_admin", "RESTORE_ROLE_TEST_PG_PASSWORD")


@pytest.fixture
def drill(tmp_path):
    r, made = runner(), []
    src = "fixture_rr_" + uuid.uuid4().hex[:8]
    r.sql("postgres", f"CREATE DATABASE {src} OWNER anomaly_admin")
    made.append(src)
    for f in MIGRATIONS:
        r.sql(src, f.read_text(encoding="utf-8"))
    r.sql(src, FABRICATE)
    dest = tmp_path / "bk"
    dest.mkdir()
    yield r, src, dest, made
    for n in made:
        try:
            r.sql("postgres", f"DROP DATABASE IF EXISTS {n}")
        except Exception:  # noqa: BLE001
            pass


def digest(r, db):
    qs = {"t": "SELECT * FROM src.project_task", "b": "SELECT batch_id, status FROM src.import_batch", "f": "SELECT * FROM app.flags",
          "a": "SELECT * FROM app.audit", "l": "SELECT version, description FROM meta.schema_migrations"}
    return {k: r.sql(db, f"SELECT count(*)||':'||md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM ({q}) x").strip()
            for k, q in qs.items()}


def test_bootstrap_roles_have_the_documented_attributes():
    rows = runner().sql("postgres", "SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls, rolcanlogin, "
                                    "rolconnlimit FROM pg_roles WHERE rolname LIKE 'anomaly\\_%' ORDER BY 1")
    got = {l.split("|")[0]: l.split("|")[1:] for l in rows.splitlines() if l}
    assert got["anomaly_admin"] == ["t", "t", "t", "t", "t", "t", "-1"]          # bootstrap administrator: every flag set


def test_real_migrations_then_backup_then_restore_with_bootstrap_admin(drill):
    r, src, dest, made = drill
    got = {l.split("|")[0]: l.split("|")[1:] for l in r.sql("postgres", "SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, "
           "rolreplication, rolbypassrls, rolcanlogin, rolconnlimit FROM pg_roles WHERE rolname LIKE 'anomaly\\_%'").splitlines() if l}
    assert got["anomaly_loader"] == ["f", "f", "f", "f", "f", "t", "4"] and got["anomaly_engine"] == ["f", "f", "f", "f", "f", "t", "10"]
    res = create_backup(r, src, dest, allow_system_drive=True)
    m = manifest.load(Path(res["backup"]))
    roles = {x["name"]: x for x in m["inventory"]["roles"]}
    assert all(roles["anomaly_admin"][k] for k in ("superuser", "createdb", "createrole", "replication", "bypassrls", "can_login"))
    assert m["inventory"]["migrations"] == ["V001", "V002", "V003", "V004"]
    tgt = "restore_rr_" + uuid.uuid4().hex[:8]
    made.append(tgt)
    out = restore_backup(r, res["backup"], tgt)
    assert out["status"] == "SUCCESS" and all(out["checks"].values()) and out["checks"]["roles"] is True
    assert digest(r, src) == digest(r, tgt)
    checks = r.sql(tgt, GRANTS_CHECK.read_text(encoding="utf-8"))
    assert "ALL CHECKS PASSED" in checks and not any(l.endswith("|f") for l in checks.splitlines())
    assert r.sql(tgt, "SELECT last_value FROM app.flags_id_seq").strip() == "900"
    assert r.sql(tgt, "SELECT has_database_privilege('anomaly_loader', current_database(), 'TEMPORARY'), "
                      "has_database_privilege('anomaly_engine', current_database(), 'TEMPORARY')").strip() == "t|f"


def test_a_backup_whose_admin_role_flags_differ_is_still_refused_not_weakened(drill):
    r, src, dest, made = drill
    res = create_backup(r, src, dest, allow_system_drive=True)
    mp = Path(res["manifest"])
    m = json.loads(mp.read_text())
    for role in m["inventory"]["roles"]:
        if role["name"] == "anomaly_admin":
            role["createdb"] = role["createrole"] = role["replication"] = role["bypassrls"] = False   # the earlier fixture's shape
    mp.write_text(json.dumps(m))
    tgt = "restore_rr_" + uuid.uuid4().hex[:8]
    with pytest.raises(Refused) as e:
        restore_backup(r, res["backup"], tgt)
    assert e.value.code == "role_attributes_mismatch"
    assert r.sql("postgres", f"SELECT count(*) FROM pg_database WHERE datname = '{tgt}'").strip() == "0"


def test_the_persistent_container_is_refused_without_starting_any_docker_command(monkeypatch):
    monkeypatch.setattr(subprocess, "Popen", lambda *a, **k: pytest.fail("a docker command was started"))
    with pytest.raises(Refused) as e:
        restore_backup(DockerRunner("niramaya-anomaly-db", "anomaly_admin", "RESTORE_ROLE_TEST_PG_PASSWORD"), "x.dump", "restore_x")
    assert e.value.code == "target_is_protected_container"
