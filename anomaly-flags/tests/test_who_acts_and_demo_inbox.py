"""Who acts on a rule's new flags (the team's supervisor or the campaign manager), and where a demo's e-mail alerts go."""
import json

import pytest
from fastapi.testclient import TestClient

from app import config as C
from app import main, workflow
from db_support import PARAMS, advance_day, login, make
from helpers import build_main_day


@pytest.fixture(scope="module")
def env():
    """The whole day, with GEOFENCE flags given to the campaign manager before any flag exists."""
    main.replay.reset()
    c = TestClient(main.app)
    h = {u: login(c, u) for u in ("S-1", "S-2", "M-1")}
    r = c.put("/api/rules/GEOFENCE", json={"acts_role": "manager"}, headers=h["M-1"])
    assert r.status_code == 200, r.text
    advance_day(main.replay)
    yield c, h
    build_main_day(main)                                    # other modules share this database


def geofence():
    f = main.db.one("SELECT * FROM flags WHERE rule_id='GEOFENCE' ORDER BY id")
    assert f, "the simulated day is expected to raise a GEOFENCE flag"
    team_supervisor = main.db.one("SELECT supervisor_id s FROM teams WHERE id=?", (f["team_id"],))["s"]
    return f, team_supervisor, {"S-1": "S-2", "S-2": "S-1"}[team_supervisor]


def test_flags_of_the_rule_go_to_the_manager_and_every_other_rule_is_unchanged(env):
    assert {f["supervisor_id"] for f in main.db.all("SELECT * FROM flags WHERE rule_id='GEOFENCE'")} == {"M-1"}
    others = main.db.all("SELECT f.supervisor_id a, t.supervisor_id b FROM flags f JOIN teams t ON t.id=f.team_id WHERE rule_id!='GEOFENCE'")
    assert others and all(o["a"] == o["b"] for o in others)


def test_the_alert_goes_to_the_manager(env):
    f, _, _ = geofence()
    assert {o["recipient_id"] for o in main.db.all("SELECT * FROM outbox WHERE flag_id=?", (f["id"],))} == {"M-1"}


def test_the_teams_supervisor_still_sees_the_flag_but_cannot_act_and_another_team_sees_nothing(env):
    c, h = env
    f, own, other = geofence()
    url = f"/api/flags/{f['id']}"
    seen = c.get(url, headers=h[own])
    assert seen.status_code == 200 and seen.json()["next_statuses"] == []
    assert c.post(url + "/transition", json={"to": "IN_REVIEW"}, headers=h[own]).status_code == 403
    assert c.post(url + "/investigation/regenerate", headers=h[own]).status_code == 403
    assert c.post(url + "/comment", json={"note": "I will ask"}, headers=h[own]).status_code == 200
    assert c.get(url, headers=h[other]).status_code == 404
    assert c.post(url + "/transition", json={"to": "IN_REVIEW"}, headers=h[other]).status_code == 404
    assert c.post(url + "/comment", json={"note": "x"}, headers=h[other]).status_code == 404
    assert main.db.one("SELECT status s FROM flags WHERE id=?", (f["id"],))["s"] == "OPEN"


def test_the_manager_can_take_the_flag_to_the_end_but_still_not_act_on_a_supervisors_flag(env):
    c, h = env
    f, _, _ = geofence()
    assert c.get(f"/api/flags/{f['id']}", headers=h["M-1"]).json()["next_statuses"]
    for to in ("IN_REVIEW", "VALIDATED", "ACTION_TAKEN", "CLOSED"):
        r = c.post(f"/api/flags/{f['id']}/transition", json={"to": to, "note": "checked on site"}, headers=h["M-1"])
        assert r.status_code == 200, r.text
    rate = main.db.one("SELECT id FROM flags WHERE rule_id='RATE' AND status='OPEN'")
    assert c.post(f"/api/flags/{rate['id']}/transition", json={"to": "IN_REVIEW"}, headers=h["M-1"]).status_code == 403


def test_the_change_is_logged_and_only_a_manager_with_a_known_role_can_make_it(env):
    c, h = env
    row = main.db.one("SELECT * FROM config_audit WHERE rule_id='GEOFENCE' ORDER BY id")
    assert json.loads(row["before"])["acts_role"] == "supervisor" and json.loads(row["after"])["acts_role"] == "manager"
    assert c.put("/api/rules/RATE", json={"acts_role": "manager"}, headers=h["S-1"]).status_code == 403
    for bad in ("admin", "", "Manager"):
        assert c.put("/api/rules/RATE", json={"acts_role": bad}, headers=h["M-1"]).status_code == 400
    assert main.db.one("SELECT acts_role a FROM rules WHERE id='RATE'")["a"] == "supervisor"


def test_flags_already_raised_stay_with_the_same_person():
    db, _, rp = make(":memory:")
    rp.prepare()
    now = advance_day(rp)
    q = "SELECT id, supervisor_id, status FROM flags ORDER BY id"
    before = db.all(q)
    mgr = db.one("SELECT * FROM users WHERE id='M-1'")
    workflow.update_rule(db, "GEOFENCE", mgr, now, {"acts_role": "manager"}, PARAMS["GEOFENCE"])
    rp.engine.evaluate(now, rule_ids=["GEOFENCE"], reconcile=True)
    assert db.all(q) == before


def test_without_a_manager_account_the_flag_falls_back_to_the_teams_supervisor():
    db, _, rp = make(":memory:")
    rp.prepare()
    db.run("UPDATE rules SET acts_role='manager'")
    db.run("DELETE FROM users WHERE role='manager'")
    advance_day(rp)
    rows = db.all("SELECT f.supervisor_id a, t.supervisor_id b FROM flags f JOIN teams t ON t.id=f.team_id")
    assert rows and all(r["a"] == r["b"] for r in rows)


# ---------------------------------------------------------------------------------------------- the demo inbox
def _emails(monkeypatch, inbox, data_class="synthetic"):
    monkeypatch.setattr(C, "DEMO_ALERT_EMAIL", inbox)
    monkeypatch.setattr(C, "PUBLIC_BASE_URL", "http://demo.example.test")
    db, _, rp = make(":memory:")
    rp.prepare()
    f = db.run("INSERT INTO flags(id,rule_id,worker_id,team_id,supervisor_id,severity,status,title,evidence,dedupe_key) "
               "VALUES(900,'LOAD_MISMATCH','W-01','T-NORTH','S-1','HIGH','OPEN','t','{}','k900')")
    assert f is not None
    db.run("UPDATE app_meta SET value=? WHERE key='data_class'", (data_class,))
    rp.engine.notifier.queue(900, {"notify": ["sms", "email"]}, "S-1", C.SIM_START)
    rows = {o["channel"]: o for o in db.all("SELECT * FROM outbox WHERE flag_id=900")}
    return rows, db.one("SELECT * FROM users WHERE id='S-1'")


def test_demo_email_goes_to_the_inbox_and_nothing_else_does(monkeypatch):
    rows, sup = _emails(monkeypatch, "inbox@demo.example.test")
    assert rows["email"]["recipient"] == "inbox@demo.example.test"
    assert rows["sms"]["recipient"] == sup["phone"] and rows["in_app"]["recipient"] == "S-1"
    assert rows["email"]["body"].endswith(" http://demo.example.test/#/flags/900")      # the address the dashboard understands


@pytest.mark.parametrize("inbox,data_class", [("", "synthetic"), ("inbox@demo.example.test", "real"), ("inbox@demo.example.test", "unknown")])
def test_without_the_setting_or_with_data_that_is_not_synthetic_the_supervisor_gets_it(monkeypatch, inbox, data_class):
    rows, sup = _emails(monkeypatch, inbox, data_class)
    assert rows["email"]["recipient"] == sup["email"]


def test_the_inbox_is_never_shown_by_the_api(env, monkeypatch):
    c, h = env
    monkeypatch.setattr(C, "DEMO_ALERT_EMAIL", "inbox@demo.example.test")
    main.replay.engine.notifier.queue(geofence()[0]["id"], {"notify": ["email"]}, "M-1", C.SIM_START)
    assert main.db.one("SELECT 1 x FROM outbox WHERE recipient='inbox@demo.example.test'")
    for url in ("/api/outbox", "/api/state", f"/api/flags/{geofence()[0]['id']}"):
        r = c.get(url, headers=h["M-1"])
        assert r.status_code == 200 and "inbox@demo" not in r.text, url
    assert "demo inbox" in c.get("/api/outbox", headers=h["M-1"]).text
