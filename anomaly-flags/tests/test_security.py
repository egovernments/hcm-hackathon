"""Authentication and team-scoping tests: who can read or change what."""
import time

import pytest
from fastapi.testclient import TestClient

from app import config as C

NORTH_WORKERS = {f"W-{i:02d}" for i in range(1, 7)}
SOUTH_WORKERS = {f"W-{i:02d}" for i in range(7, 13)}


@pytest.fixture(scope="module")
def env():
    from app import main
    main.replay.reset()
    t = C.SIM_START
    while t < C.SIM_END:
        t += 300
        main.replay.advance_to(t)
    main.replay.sim_anchor, main.replay.wall_anchor = t, time.time()
    c = TestClient(main.app)
    heads = {}
    for uid in ("S-1", "S-2", "M-1"):
        tok = c.post("/api/login", json={"user_id": uid, "pin": C.DEMO_PIN}).json()["token"]
        heads[uid] = {"X-Token": tok}
    return main, c, heads


def flag_id(main, supervisor, rule=None):
    q, a = "SELECT id FROM flags WHERE supervisor_id=?", [supervisor]
    if rule:
        q, a = q + " AND rule_id=?", a + [rule]
    return main.db.one(q + " ORDER BY id LIMIT 1", a)["id"]


# ---------------------------------------------------------------- unauthenticated access
GET_PATHS = ["/api/state", "/api/users", "/api/rules", "/api/config-log", "/api/feedback", "/api/metrics", "/api/outbox", "/api/flags/1"]


@pytest.mark.parametrize("path", GET_PATHS)
def test_protected_get_endpoints_reject_anonymous_and_bad_tokens(env, path):
    _, c, _ = env
    assert c.get(path).status_code == 401
    assert c.get(path, headers={"X-Token": "not-a-real-token"}).status_code == 401


def test_protected_write_endpoints_reject_anonymous(env):
    _, c, _ = env
    assert c.post("/api/flags/1/transition", json={"to": "IN_REVIEW"}).status_code == 401
    assert c.post("/api/flags/1/comment", json={"note": "x"}).status_code == 401
    assert c.put("/api/rules/GEOFENCE", json={"severity": "LOW"}).status_code == 401
    assert c.post("/api/replay", json={"action": "reset"}).status_code == 401


def test_public_endpoints_expose_no_campaign_data(env):
    _, c, _ = env
    assert c.get("/api/health").json() == {"ok": True}
    assert c.get("/api/login-options").json() == []          # accounts are not listed unless SHOW_LOGIN_USERS=1


def test_login_rejects_wrong_pin_and_unknown_user_identically(env):
    _, c, _ = env
    a = c.post("/api/login", json={"user_id": "S-1", "pin": "wrong"})
    b = c.post("/api/login", json={"user_id": "nobody", "pin": C.DEMO_PIN})
    assert a.status_code == b.status_code == 401 and a.json() == b.json()


# ---------------------------------------------------------------- /api/users
def test_users_endpoint_is_scoped_by_role(env):
    _, c, h = env
    assert [u["id"] for u in c.get("/api/users", headers=h["S-1"]).json()] == ["S-1"]
    assert [u["id"] for u in c.get("/api/users", headers=h["S-2"]).json()] == ["S-2"]
    assert {u["id"] for u in c.get("/api/users", headers=h["M-1"]).json()} == {"S-1", "S-2", "M-1"}
    for body in c.get("/api/users", headers=h["S-1"]).json():
        assert set(body) == {"id", "name", "role"}            # no phone or email


# ---------------------------------------------------------------- /api/metrics
def test_metrics_only_cover_the_supervisors_own_team(env):
    main, c, h = env
    own = {"S-1": ("T-NORTH", NORTH_WORKERS), "S-2": ("T-SOUTH", SOUTH_WORKERS)}
    totals = 0
    for sup, (team, workers) in own.items():
        m = c.get("/api/metrics", headers=h[sup]).json()
        in_db = main.db.one("SELECT COUNT(*) n FROM flags WHERE team_id=? AND status!='SUPERSEDED'", (team,))["n"]
        assert m["flags_raised"] == in_db > 0
        assert {d["worker"] for d in m["accuracy"]["detail"]} <= workers
        assert m["accuracy"]["planted"] == main.db.one(
            "SELECT COUNT(*) n FROM planted p JOIN workers w ON w.id=p.worker_id WHERE w.team_id=? AND p.is_decoy=0", (team,))["n"]
        assert sum(v["raised"] for v in m["per_rule"].values()) == in_db
        totals += m["flags_raised"]
    mgr = c.get("/api/metrics", headers=h["M-1"]).json()
    assert mgr["flags_raised"] == totals                       # the manager sees every team
    assert {d["worker"] for d in mgr["accuracy"]["detail"]} & SOUTH_WORKERS and {d["worker"] for d in mgr["accuracy"]["detail"]} & NORTH_WORKERS


def test_decoy_of_another_team_is_not_revealed_in_metrics(env):
    _, c, h = env
    # the decoy (W-09) belongs to the south team
    assert c.get("/api/metrics", headers=h["S-1"]).json()["accuracy"]["decoys"] == 0
    assert c.get("/api/metrics", headers=h["S-2"]).json()["accuracy"]["decoys"] == 1


# ---------------------------------------------------------------- other cross-team reads
def test_state_lists_only_own_workers_flags_and_event_count(env):
    main, c, h = env
    for sup, team, workers in (("S-1", "T-NORTH", NORTH_WORKERS), ("S-2", "T-SOUTH", SOUTH_WORKERS)):
        st = c.get("/api/state", headers=h[sup]).json()
        assert {w["id"] for w in st["workers"]} == workers
        assert st["flags"] and all(f["team_id"] == team for f in st["flags"])
        own_events = main.db.one("SELECT COUNT(*) n FROM events WHERE worker_id IN (SELECT id FROM workers WHERE team_id=?)", (team,))["n"]
        assert st["events_received"] == own_events
        assert st["events_received"] < main.db.one("SELECT COUNT(*) n FROM events")["n"]


def test_flag_detail_comment_and_transition_are_404_for_other_team(env):
    main, c, h = env
    for me, other in (("S-1", "S-2"), ("S-2", "S-1")):
        fid = flag_id(main, other)
        assert c.get(f"/api/flags/{fid}", headers=h[me]).status_code == 404
        assert c.post(f"/api/flags/{fid}/comment", headers=h[me], json={"note": "hello"}).status_code == 404
        assert c.post(f"/api/flags/{fid}/transition", headers=h[me], json={"to": "IN_REVIEW"}).status_code == 404
        assert main.db.one("SELECT status FROM flags WHERE id=?", (fid,))["status"] == "OPEN"     # nothing changed
        assert main.db.one("SELECT COUNT(*) n FROM audit WHERE flag_id=? AND actor=?", (fid, me))["n"] == 0


def test_manager_can_read_every_flag_but_cannot_act_on_it(env):
    main, c, h = env
    fid = flag_id(main, "S-1")
    assert c.get(f"/api/flags/{fid}", headers=h["M-1"]).status_code == 200
    assert c.post(f"/api/flags/{fid}/transition", headers=h["M-1"], json={"to": "IN_REVIEW"}).status_code == 403


def test_feedback_only_counts_own_teams_dismissals(env):
    main, c, h = env
    fid = flag_id(main, "S-2", "DOWN_SYNC")
    r = c.post(f"/api/flags/{fid}/transition", headers=h["S-2"], json={"to": "DISMISSED", "reason_code": "DEVICE_OR_NETWORK", "note": "phone off"})
    assert r.status_code == 200
    north = {x["rule_id"]: x for x in c.get("/api/feedback", headers=h["S-1"]).json()}["DOWN_SYNC"]
    south = {x["rule_id"]: x for x in c.get("/api/feedback", headers=h["S-2"]).json()}["DOWN_SYNC"]
    assert north["dismissed"] == 0 and north["recent"] == [] and north["reasons"] == {}
    assert south["dismissed"] == 1 and south["reasons"] == {"DEVICE_OR_NETWORK": 1}


def test_outbox_only_contains_own_alerts(env):
    main, c, h = env
    for sup in ("S-1", "S-2"):
        rows = c.get("/api/outbox", headers=h[sup]).json()
        assert rows
        mine = {r["id"] for r in main.db.all("SELECT f.id FROM flags f WHERE f.supervisor_id=?", (sup,))}
        assert all(r["flag_id"] in mine for r in rows)
        assert all(sup in r["recipient"] or r["recipient"].startswith("+91") or "@" in r["recipient"] for r in rows)


# ---------------------------------------------------------------- privileged endpoints
def test_supervisors_cannot_change_rules_or_control_the_replay(env):
    _, c, h = env
    assert c.put("/api/rules/GEOFENCE", headers=h["S-1"], json={"severity": "LOW"}).status_code == 403
    for action in ({"action": "reset"}, {"action": "speed", "speed": 10}, {"action": "jump", "speed": 12}):
        assert c.post("/api/replay", headers=h["S-1"], json=action).status_code == 403


def test_supervisor_without_a_team_sees_nothing(env):
    main, c, _ = env
    main.db.run("INSERT INTO users VALUES('S-9','Unassigned','supervisor','','')")
    try:
        tok = c.post("/api/login", json={"user_id": "S-9", "pin": C.DEMO_PIN}).json()["token"]
        h = {"X-Token": tok}
        st = c.get("/api/state", headers=h).json()
        assert st["workers"] == [] and st["flags"] == [] and st["events_received"] == 0
        m = c.get("/api/metrics", headers=h).json()
        assert m["flags_raised"] == 0 and m["accuracy"]["planted"] == 0 and m["accuracy"]["detail"] == []
        assert all(x["raised"] == 0 for x in c.get("/api/feedback", headers=h).json())
        assert c.get("/api/outbox", headers=h).json() == []
    finally:
        main.db.run("DELETE FROM users WHERE id='S-9'")


# ---------------------------------------------------------------- /api/config-log and /api/rules
def _make_rule_change(main, c, h):
    r = c.put("/api/rules/GEOFENCE", headers=h["M-1"], json={"params": {"radius_factor": 1.5}})
    assert r.status_code == 200
    return r.json()["effect"]


def test_config_log_manager_sees_full_log_supervisor_sees_no_cross_team_counts(env):
    main, c, h = env
    effect = _make_rule_change(main, c, h)
    assert effect["superseded"] >= 1                        # the south-team decoy flag is superseded by this change

    mgr = c.get("/api/config-log", headers=h["M-1"]).json()
    assert mgr and mgr[0]["rule_id"] == "GEOFENCE"
    assert mgr[0]["effect"] == effect                       # manager keeps the complete log, counts included

    for sup in ("S-1", "S-2"):
        rows = c.get("/api/config-log", headers=h[sup]).json()
        assert len(rows) == len(mgr)
        assert rows[0]["rule_id"] == "GEOFENCE" and rows[0]["actor"] == "M-1"
        assert rows[0]["before"]["params"]["radius_factor"] == 1.0           # policy details stay visible
        assert rows[0]["after"]["params"]["radius_factor"] == 1.5
        assert all(r["effect"] is None for r in rows)
        assert "created" not in str(rows) and "superseded" not in str(rows)  # no counts leak anywhere in the payload


def test_config_log_requires_login(env):
    _, c, _ = env
    assert c.get("/api/config-log").status_code == 401


def test_rules_remain_readable_by_every_signed_in_user(env):
    _, c, h = env
    for uid in ("S-1", "S-2", "M-1"):
        r = c.get("/api/rules", headers=h[uid])
        assert r.status_code == 200 and len(r.json()) == 7
    assert c.get("/api/rules").status_code == 401
