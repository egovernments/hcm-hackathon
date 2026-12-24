"""T01: a restart must never erase application history, and the demo reset must be a deliberate, guarded act.

Every test uses its own temporary SQLite file (or :memory:). No PostgreSQL, HCM, Docker or network is touched."""
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import config as C
from app.db import DATA_TABLES, Db
from app.replay import ResetRefused

# Shared helpers live in tests/db_support.py (plain functions, imported the same way as tests/helpers.py).
from db_support import advance_day, build_history, login, make, snapshot

ROOT = Path(__file__).resolve().parent.parent


@pytest.fixture(scope="module")
def template(tmp_path_factory):
    """A database with full history, built once. Tests work on copies of it."""
    p = tmp_path_factory.mktemp("history") / "template.db"
    ids = build_history(p)
    return p, ids, snapshot(p)


@pytest.fixture()
def copy_of_history(template, tmp_path):
    p = tmp_path / "app.db"
    shutil.copy(template[0], p)
    return p


@pytest.fixture()
def no_wipe(monkeypatch):
    """Any call to the destructive wipe fails the test."""
    def boom(self):
        raise AssertionError("Db.wipe() was called")
    monkeypatch.setattr(Db, "wipe", boom)


@pytest.fixture()
def reset_disabled(monkeypatch):
    monkeypatch.setattr(C, "ALLOW_DEMO_RESET", False)


# ------------------------------------------------------------------------------------------------- the fixture is meaningful
def test_the_history_under_test_really_contains_every_kind_of_record(template):
    snap = template[2]
    assert len(snap["flags"]) >= 10 and len(snap["audit"]) > len(snap["flags"])
    assert any(r[6] == "CLOSED" for r in snap["audit"])
    assert len(snap["dismissals"]) == 1
    assert max(r[2] for r in snap["investigations"]) >= 2                       # an investigation has version 2
    assert len(snap["config_audit"]) == 1 and any(r[0] == "GEOFENCE" and r[10] > 1 for r in snap["rules"])
    assert len(snap["outbox"]) > 0 and len(snap["access_log"]) == 1


# ------------------------------------------------------------------------------------------------- empty database
def test_an_empty_database_is_seeded_once_and_marked_synthetic(tmp_path, no_wipe):
    db, _, rp = make(tmp_path / "new.db")
    assert not db.has_data()
    assert rp.prepare() == "seeded"                                             # and no_wipe proves seeding did not wipe
    assert db.has_data() and db.meta("data_class") == "synthetic"
    assert db.one("SELECT COUNT(*) n FROM users")["n"] == 3 and db.one("SELECT COUNT(*) n FROM events_source")["n"] > 1000
    assert db.one("SELECT COUNT(*) n FROM flags")["n"] == 0 and rp.released == 0.0


def test_starting_twice_on_the_same_file_does_not_seed_twice(tmp_path, no_wipe):
    p = tmp_path / "new.db"
    db, _, rp = make(p)
    rp.prepare()
    first = snapshot(p)
    db.conn.close()
    db2, _, rp2 = make(p)
    assert rp2.prepare() == "resumed"
    assert snapshot(p) == first


# ------------------------------------------------------------------------------------------------- restart keeps everything
@pytest.fixture()
def restarted(copy_of_history, template, no_wipe):
    db, inv, rp = make(copy_of_history)
    outcome = rp.prepare()
    db.conn.close()
    return outcome, snapshot(copy_of_history), template[2]


def test_an_existing_database_is_resumed_and_unchanged_by_startup(restarted):
    outcome, after, before = restarted
    assert outcome == "resumed"
    assert after == before


@pytest.mark.parametrize("table", DATA_TABLES + ["app_meta"])
def test_every_table_survives_a_restart_row_for_row(restarted, table):
    _, after, before = restarted
    assert after[table] == before[table]


def test_flags_and_their_statuses_survive_a_restart(restarted):
    _, after, before = restarted
    assert len(after["flags"]) == len(before["flags"]) >= 10
    assert {r[7] for r in after["flags"]} >= {"CLOSED", "DISMISSED", "SUPERSEDED", "OPEN"}


def test_audit_history_survives_a_restart(restarted, template):
    _, after, _ = restarted
    a = template[1][0]
    assert [r[6] for r in after["audit"] if r[1] == a] == ["CREATED", "IN_REVIEW", "VALIDATED", "ACTION_TAKEN", "CLOSED"]


def test_dismissals_survive_a_restart(restarted, template):
    _, after, _ = restarted
    assert [(r[1], r[3]) for r in after["dismissals"]] == [(template[1][1], "OUTSIDE_AREA_LEGITIMATE")]


def test_investigations_and_all_their_versions_survive_a_restart(restarted, template):
    _, after, before = restarted
    a = template[1][0]
    assert sorted(r[2] for r in after["investigations"] if r[1] == a) == [1, 2]
    assert after["investigations"] == before["investigations"]


def test_rule_configuration_and_configuration_audit_survive_a_restart(restarted):
    _, after, _ = restarted
    geo = next(r for r in after["rules"] if r[0] == "GEOFENCE")
    assert '"radius_factor":1.5' in geo[7] and geo[10] == 2
    assert len(after["config_audit"]) == 1


def test_outbox_and_access_log_survive_a_restart(restarted):
    _, after, before = restarted
    assert after["outbox"] == before["outbox"] and len(after["outbox"]) > 0
    assert after["access_log"] == before["access_log"] and len(after["access_log"]) == 1


def test_the_replay_resumes_without_duplicating_events_or_flags(copy_of_history, template):
    db, inv, rp = make(copy_of_history)
    rp.prepare()
    flags_before = db.one("SELECT COUNT(*) n FROM flags")["n"]
    t = advance_day(rp)                                     # would raise IntegrityError if released events were inserted again
    assert db.one("SELECT COUNT(*) n FROM events")["n"] == db.one("SELECT COUNT(*) n FROM events_source")["n"]
    assert db.one("SELECT COUNT(*) n FROM flags")["n"] == flags_before
    assert rp.now() >= C.SIM_START and t == C.SIM_END
    db.conn.close()


def test_a_database_with_records_but_no_synthetic_marker_is_kept_at_startup(tmp_path, no_wipe, caplog):
    p = tmp_path / "foreign.db"
    db, _, rp = make(p)
    db.run("INSERT INTO users VALUES('X-1','Someone','supervisor','','')")
    before = snapshot(p)
    with caplog.at_level("WARNING"):
        assert rp.prepare() == "resumed"
    assert snapshot(p) == before and "not marked synthetic" in caplog.text
    db.conn.close()


# ------------------------------------------------------------------------------------------------- startup never wipes
def test_normal_startup_never_calls_the_destructive_wipe_for_empty_or_existing_databases(tmp_path, copy_of_history, no_wipe):
    db1, _, rp1 = make(tmp_path / "empty.db")
    rp1.prepare()
    db2, _, rp2 = make(copy_of_history)
    rp2.prepare()                                           # no_wipe raises if either path wipes
    db1.conn.close()
    db2.conn.close()


@pytest.fixture()
def served(monkeypatch, copy_of_history):
    """The real FastAPI app, pointed at the copied history database, started through its real lifespan."""
    from app import main
    db, inv, rp = make(copy_of_history)
    monkeypatch.setattr(main, "db", db)
    monkeypatch.setattr(main, "investigations", inv)
    monkeypatch.setattr(main, "replay", rp)
    return main, db



def test_application_lifespan_keeps_history_and_never_wipes(served, template, no_wipe):
    main, db = served
    with TestClient(main.app) as c:                         # runs the real start-up and shut-down
        h = login(c, "M-1")
        state = c.get("/api/state", headers=h).json()
        assert len(state["flags"]) == len(template[2]["flags"])
        assert c.get("/api/health").status_code == 200
    db.conn.close()
    assert snapshot(db.path)["audit"][:len(template[2]["audit"])] == template[2]["audit"]   # start-up and shut-down added nothing to it


# ------------------------------------------------------------------------------------------------- reset: off by default, guarded
def test_reset_is_off_unless_the_environment_says_exactly_one():
    env = {k: v for k, v in os.environ.items() if k != "NIRAMAYA_ALLOW_DEMO_RESET"}
    out = subprocess.run([sys.executable, "-c", "import app.config as C; print(C.ALLOW_DEMO_RESET)"], cwd=ROOT, env=env,
                         capture_output=True, text=True, timeout=60)
    assert out.stdout.strip() == "False", out.stderr


@pytest.mark.parametrize("raw", [None, "", "0", "true", "TRUE", "yes", "on", " 1", "1 ", "01", "2", "-1", "enabled", "1\n"])
def test_missing_or_malformed_values_fail_closed(raw):
    assert C.strict_flag(raw) is False


def test_only_the_exact_text_one_enables_it_including_through_a_real_process_start():
    assert C.strict_flag("1") is True
    for raw, want in (("true", "False"), ("", "False"), ("1", "True")):
        out = subprocess.run([sys.executable, "-c", "import app.config as C; print(C.ALLOW_DEMO_RESET)"], cwd=ROOT,
                             env={**os.environ, "NIRAMAYA_ALLOW_DEMO_RESET": raw}, capture_output=True, text=True, timeout=60)
        assert out.stdout.strip() == want, (raw, out.stderr)


def test_reset_is_refused_when_not_enabled_and_changes_nothing(copy_of_history, template, reset_disabled):
    db, _, rp = make(copy_of_history)
    rp.prepare()
    with pytest.raises(ResetRefused, match="disabled"):
        rp.reset()
    db.conn.close()
    assert snapshot(copy_of_history) == template[2]


def test_the_manager_endpoint_answers_403_when_reset_is_not_enabled_and_keeps_everything(served, template, reset_disabled):
    main, db = served
    with TestClient(main.app) as c:
        h = login(c, "M-1")
        r = c.post("/api/replay", json={"action": "reset"}, headers=h)
        assert r.status_code == 403 and "disabled" in r.json()["detail"]
        assert c.post("/api/replay", json={"action": "reset", "speed": 150}, headers=h).status_code == 403
        assert c.post("/api/replay", json={"action": "speed", "speed": 0}, headers=h).status_code == 200    # normal controls unaffected
        assert c.get("/api/state", headers=h).json()["demo_reset"] is False
    db.conn.close()
    assert snapshot(db.path)["flags"] == template[2]["flags"] and snapshot(db.path)["audit"] == template[2]["audit"]


def test_existing_authentication_and_role_checks_still_come_first(served, reset_disabled):
    main, db = served
    with TestClient(main.app) as c:
        assert c.post("/api/replay", json={"action": "reset"}).status_code == 401
        assert c.post("/api/replay", json={"action": "reset"}, headers=login(c, "S-1")).status_code == 403
    db.conn.close()


def test_reset_on_a_database_that_is_not_marked_synthetic_is_refused_even_when_enabled(tmp_path, monkeypatch):
    monkeypatch.setattr(C, "ALLOW_DEMO_RESET", True)
    p = tmp_path / "real.db"
    db, _, rp = make(p)
    db.run("INSERT INTO users VALUES('X-1','Someone','supervisor','','')")
    before = snapshot(p)
    with pytest.raises(ResetRefused, match="not marked as synthetic"):
        rp.reset()
    db.conn.close()
    assert snapshot(p) == before


def test_removing_the_marker_makes_a_seeded_database_unresettable(copy_of_history, monkeypatch):
    monkeypatch.setattr(C, "ALLOW_DEMO_RESET", True)
    db, _, rp = make(copy_of_history)
    db.run("DELETE FROM app_meta")
    with pytest.raises(ResetRefused):
        rp.reset()
    assert db.one("SELECT COUNT(*) n FROM flags")["n"] > 0
    db.conn.close()


def test_an_empty_database_can_be_seeded_through_reset_even_when_disabled(tmp_path, reset_disabled):
    db, _, rp = make(tmp_path / "e.db")
    rp.reset()                                             # nothing to destroy
    assert db.meta("data_class") == "synthetic"
    db.conn.close()


# ------------------------------------------------------------------------------------------------- explicit demo reset
def test_the_explicit_demo_reset_works_when_enabled_and_clears_history(copy_of_history, monkeypatch):
    monkeypatch.setattr(C, "ALLOW_DEMO_RESET", True)
    db, inv, rp = make(copy_of_history)
    rp.prepare()
    rp.reset(150)
    assert db.one("SELECT COUNT(*) n FROM flags")["n"] == 0 and db.one("SELECT COUNT(*) n FROM audit")["n"] == 0
    assert db.one("SELECT COUNT(*) n FROM investigations")["n"] == 0 and db.one("SELECT COUNT(*) n FROM access_log")["n"] == 0
    assert db.one("SELECT COUNT(*) n FROM events")["n"] == 0 and db.one("SELECT COUNT(*) n FROM events_source")["n"] > 1000
    assert db.meta("data_class") == "synthetic" and rp.speed == 150 and rp.released == 0.0
    db.conn.close()


def test_the_manager_can_reset_through_the_api_when_enabled(served, monkeypatch):
    monkeypatch.setattr(C, "ALLOW_DEMO_RESET", True)
    main, db = served
    with TestClient(main.app) as c:
        h = login(c, "M-1")
        assert c.get("/api/state", headers=h).json()["demo_reset"] is True
        assert c.post("/api/replay", json={"action": "reset"}, headers=h).status_code == 200
        state = c.get("/api/state", headers=h).json()
        assert state["flags"] == [] and state["sim_now"] < C.SIM_START + 120
    db.conn.close()


# ------------------------------------------------------------------------------------------------- persistent Docker storage
def test_the_image_keeps_its_database_on_a_volume_not_in_tmp():
    text = (ROOT / "Dockerfile").read_text()
    env = re.search(r"^ENV .*\bDB_PATH=(\S+)", text, re.M)
    assert env and env.group(1) == "/data/niramaya.db"
    code = "\n".join(l for l in text.replace("\r", "").split("\n") if not l.lstrip().startswith("#"))   # comments may say "/tmp"
    assert "/tmp" not in code
    assert re.search(r'^VOLUME \["/data"\]', text, re.M) and "install -d -o app /data" in text


def test_compose_mounts_a_named_volume_and_keeps_the_reset_off_by_default():
    yaml = pytest.importorskip("yaml")
    cfg = yaml.safe_load((ROOT / "docker-compose.yml").read_text())
    svc = cfg["services"]["engine"]
    assert "niramaya_engine_data:/data" in svc["volumes"]
    assert "niramaya_engine_data" in cfg["volumes"] and not (cfg["volumes"]["niramaya_engine_data"] or {}).get("external")
    assert svc["environment"]["DB_PATH"] == "/data/niramaya.db"
    assert svc["environment"]["NIRAMAYA_ALLOW_DEMO_RESET"] == "${NIRAMAYA_ALLOW_DEMO_RESET:-0}"
    assert svc["environment"]["DEMO_PIN"].startswith("${DEMO_PIN:?")          # required from the environment, never written here
    assert all(p.startswith("127.0.0.1:") for p in svc["ports"])
    assert cfg["name"] == "niramaya-engine"                                   # its own project: it cannot touch the data-platform one


def test_local_development_keeps_a_relative_file_database_that_git_ignores():
    out = subprocess.run([sys.executable, "-c", "import app.config as C; print(C.DB_PATH)"], cwd=ROOT,
                         env={k: v for k, v in os.environ.items() if k != "DB_PATH"}, capture_output=True, text=True, timeout=60)
    assert out.stdout.strip() == "data/niramaya.db"
    assert re.search(r"^data/$", (ROOT / ".gitignore").read_text(), re.M)
