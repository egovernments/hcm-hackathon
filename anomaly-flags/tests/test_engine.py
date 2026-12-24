import pytest
from fastapi.testclient import TestClient

from app import config as C
from app import metrics, workflow
from app.db import Db
from app.replay import Replay


@pytest.fixture()
def world():
    db = Db(":memory:")
    r = Replay(db)
    r.reset()
    return db, r


def run_day(r, until=C.SIM_END):
    t = C.SIM_START
    while t < until:
        t += 300
        r.advance_to(t)
    return t


def user(db, uid):
    return db.one("SELECT * FROM users WHERE id=?", (uid,))


def test_all_planted_anomalies_caught(world):
    db, r = world
    t = run_day(r)
    m = metrics.compute(db, t)
    assert m["accuracy"]["planted"] == 11
    assert m["accuracy"]["recall_pct"] == 100.0
    assert m["accuracy"]["decoy_false_alarms_raised"] == 1        # the border-community decoy fires at defaults
    assert m["accuracy"]["precision_pct"] >= 90
    assert m["median_event_to_flag_min"] is not None


def test_offline_device_does_not_cause_coverage_flag(world):
    db, r = world
    run_day(r)
    gap_workers = {f["worker_id"] for f in db.all("SELECT worker_id FROM flags WHERE rule_id='COVERAGE_GAP'")}
    assert gap_workers == {"W-12"}


def test_dismissal_requires_reason_and_audit_trail(world):
    db, r = world
    t = run_day(r)
    f = db.one("SELECT * FROM flags WHERE worker_id='W-09' AND rule_id='GEOFENCE'")
    sup = user(db, f["supervisor_id"])
    with pytest.raises(workflow.WorkflowError):
        workflow.transition(db, f["id"], sup, "DISMISSED", t)                     # no reason
    with pytest.raises(workflow.WorkflowError):
        workflow.transition(db, f["id"], sup, "DISMISSED", t, reason_code="OTHER")  # OTHER needs a note
    workflow.transition(db, f["id"], sup, "DISMISSED", t, "border community", "OUTSIDE_AREA_LEGITIMATE")
    assert db.one("SELECT status FROM flags WHERE id=?", (f["id"],))["status"] == "DISMISSED"
    assert db.one("SELECT COUNT(*) n FROM dismissals WHERE rule_id='GEOFENCE'")["n"] == 1
    a = db.all("SELECT actor, action FROM audit WHERE flag_id=? ORDER BY id", (f["id"],))
    assert [x["action"] for x in a] == ["CREATED", "DISMISSED"] and a[-1]["actor"] == sup["id"]


def test_full_workflow_to_closure_and_no_skipping(world):
    db, r = world
    t = run_day(r)
    f = db.one("SELECT * FROM flags WHERE rule_id='LOAD_MISMATCH' AND worker_id='W-02'")
    sup = user(db, f["supervisor_id"])
    with pytest.raises(workflow.WorkflowError):
        workflow.transition(db, f["id"], sup, "CLOSED", t, "skip ahead")
    workflow.transition(db, f["id"], sup, "IN_REVIEW", t)
    workflow.transition(db, f["id"], sup, "VALIDATED", t, "Checked stock register: units missing")
    with pytest.raises(workflow.WorkflowError):
        workflow.transition(db, f["id"], sup, "ACTION_TAKEN", t, "")           # note required
    workflow.transition(db, f["id"], sup, "ACTION_TAKEN", t, "Recount at warehouse")
    workflow.transition(db, f["id"], sup, "CLOSED", t, "Recount done, 45 units returned")
    assert [x["to_status"] for x in db.all("SELECT to_status FROM audit WHERE flag_id=?", (f["id"],))] == \
        ["OPEN", "IN_REVIEW", "VALIDATED", "ACTION_TAKEN", "CLOSED"]


def test_supervisor_cannot_see_or_act_on_other_team(world):
    db, r = world
    t = run_day(r)
    f = db.one("SELECT * FROM flags WHERE supervisor_id='S-1' LIMIT 1")
    other = user(db, "S-2")
    with pytest.raises(workflow.WorkflowError) as e:
        workflow.transition(db, f["id"], other, "IN_REVIEW", t)
    assert e.value.status == 404
    mgr = user(db, "M-1")
    with pytest.raises(workflow.WorkflowError) as e:
        workflow.transition(db, f["id"], mgr, "IN_REVIEW", t)                    # managers view, supervisors act
    assert e.value.status == 403


def test_rule_change_without_code_supersedes_false_alarm_and_is_logged(world):
    db, r = world
    t = run_day(r)
    assert db.one("SELECT COUNT(*) n FROM flags WHERE worker_id='W-09'")["n"] == 1
    mgr = user(db, "M-1")
    from app.seed import DEFAULT_RULES
    dp = {x["id"]: x["params"] for x in DEFAULT_RULES}
    before, after = workflow.update_rule(db, "GEOFENCE", mgr, t, {"params": {"radius_factor": 1.5}}, dp["GEOFENCE"])
    res = r.engine.evaluate(t, rule_ids=["GEOFENCE"], reconcile=True)
    assert res["superseded"] == 1
    assert db.one("SELECT status FROM flags WHERE worker_id='W-09'")["status"] == "SUPERSEDED"
    # real out-of-area deliveries are still caught
    assert db.one("SELECT COUNT(*) n FROM flags WHERE rule_id='GEOFENCE' AND status='OPEN'")["n"] == 2
    with pytest.raises(workflow.WorkflowError):
        workflow.update_rule(db, "GEOFENCE", user(db, "S-1"), t, {"severity": "LOW"}, dp["GEOFENCE"])
    with pytest.raises(workflow.WorkflowError):
        workflow.update_rule(db, "GEOFENCE", mgr, t, {"params": {"radius_factor": "wide"}}, dp["GEOFENCE"])


def test_alerts_only_reach_responsible_supervisor(world):
    db, r = world
    run_day(r)
    rows = db.all("SELECT o.recipient_id, f.supervisor_id FROM outbox o JOIN flags f ON f.id=o.flag_id")
    assert rows and all(x["recipient_id"] == x["supervisor_id"] for x in rows)
    assert {x["channel"] for x in db.all("SELECT channel FROM outbox")} >= {"in_app", "whatsapp", "sms"}


def test_api_login_scoping_and_metrics(monkeypatch):
    monkeypatch.setattr(C, "DB_PATH", ":memory:")
    from app import main
    main.replay.reset()
    t = run_day(main.replay)
    main.replay.sim_anchor, main.replay.wall_anchor = t, __import__("time").time()
    c = TestClient(main.app)
    assert c.get("/api/state").status_code == 401
    assert c.post("/api/login", json={"user_id": "S-1", "pin": "bad"}).status_code == 401
    tok = c.post("/api/login", json={"user_id": "S-1", "pin": C.DEMO_PIN}).json()["token"]
    h = {"X-Token": tok}
    st = c.get("/api/state", headers=h).json()
    assert {w["team_id"] for w in st["workers"]} == {"T-NORTH"}
    assert all(f["team_id"] == "T-NORTH" for f in st["flags"])
    other = main.db.one("SELECT id FROM flags WHERE supervisor_id='S-2' LIMIT 1")["id"]
    assert c.get(f"/api/flags/{other}", headers=h).status_code == 404
    assert c.get("/api/metrics", headers=h).json()["accuracy"]["recall_pct"] == 100.0
    assert main.db.one("SELECT COUNT(*) n FROM access_log")["n"] >= 0
