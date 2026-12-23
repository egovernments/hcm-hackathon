"""A duplicate-beneficiary match across teams must not show one team's worker, household, record or location to the other.

The seeded day has both kinds: W-04 and W-06 (same team, supervisor S-1) and W-02 (North) with W-08 (South, supervisor S-2)."""
import json
import re

import pytest
from fastapi.testclient import TestClient

from app import main, workflow
from db_support import login
from helpers import build_main_day


@pytest.fixture(scope="module")
def env():
    build_main_day(main)
    main.investigations.process_pending()
    c = TestClient(main.app)
    return c, {u: login(c, u) for u in ("S-1", "S-2", "M-1")}


def dup_flag(worker):
    return main.db.one("SELECT * FROM flags WHERE rule_id='DUPLICATE_BENEFICIARY' AND worker_id=?", (worker,))


def foreign_secrets(flag):
    """Every value in the stored evidence that belongs to a delivery made outside the flag's team."""
    ev = json.loads(flag["evidence"])
    team = {w["id"] for w in main.db.all("SELECT id FROM workers WHERE team_id=?", (flag["team_id"],))}
    out = []
    for d in ev["deliveries"]:
        if d["worker"] not in team:
            area = main.db.one("SELECT area_name FROM workers WHERE id=?", (d["worker"],))["area_name"]
            out += [d["worker"], d["household"], area, str(d["lat"]), str(d["lon"]), str(d["ts"])]
    assert out, "the fixture flag is expected to be cross-team"
    return out


def assert_hidden(payload, flag):
    blob = json.dumps(payload)
    for secret in foreign_secrets(flag):
        assert secret not in blob, f"{secret} from another team is in the response"
    team = {w["id"] for w in main.db.all("SELECT id FROM workers WHERE team_id=?", (flag["team_id"],))}
    assert set(re.findall(r"W-\d\d", blob)) <= team


def test_same_team_duplicate_evidence_stays_complete(env):
    c, h = env
    f = dup_flag("W-06")
    ev = c.get(f"/api/flags/{f['id']}", headers=h["S-1"]).json()["flag"]["evidence"]
    assert ev == json.loads(f["evidence"])
    assert [d["worker"] for d in ev["deliveries"]] == ["W-04", "W-06"] and len(ev["points"]) == 2
    inv = c.get(f"/api/flags/{f['id']}/investigation", headers=h["S-1"]).json()["investigation"]
    text = json.dumps(inv)
    assert "W-04" in text and "W-06" in text and "metres" not in inv["result"]["summary"]["text"]
    assert any(x["kind"] == "gap_and_distance" for x in inv["facts"])


def test_cross_team_flag_detail_shows_own_record_and_only_that_a_match_may_exist(env):
    c, h = env
    f = dup_flag("W-08")
    body = c.get(f"/api/flags/{f['id']}", headers=h["S-2"]).json()
    ev = body["flag"]["evidence"]
    assert [d["worker"] for d in ev["deliveries"]] == ["W-08"]
    assert [p["id"] for p in ev["points"]] == [ev["deliveries"][0]["id"]]
    assert ev["cross_team_match"] is True and ev["beneficiary"] and ev["cycle"] == 1
    assert_hidden(body, f)


def test_cross_team_investigation_does_not_bring_the_hidden_details_back(env):
    c, h = env
    f = dup_flag("W-08")
    body = c.get(f"/api/flags/{f['id']}/investigation", headers=h["S-2"]).json()
    inv = body["investigation"]
    assert inv["status"] == "DONE" and inv["result"]["hypotheses"]
    assert "outside this team" in json.dumps(inv["facts"])
    assert not {"gap_and_distance", "age_consistency"} & {x["kind"] for x in inv["facts"]}     # both compare the two records
    assert_hidden(body, f)
    hidden_events = [d["id"] for d in json.loads(f["evidence"])["deliveries"] if d["worker"] != "W-08"]
    for fact in inv["facts"]:
        if fact["source"]["table"] == "events":
            assert not set(fact["source"]["ids"]) & set(hidden_events)
    stored = main.db.all("SELECT pack, result FROM investigations WHERE flag_id=?", (f["id"],))
    assert_hidden([[json.loads(r["pack"]), json.loads(r["result"])] for r in stored], f)


def test_an_investigation_stored_before_the_fix_is_not_served(env):
    c, h = env
    f = dup_flag("W-08")
    leaked = {"privacy": {"worker_identifiers": "codes only"},
              "facts": [{"id": "F1", "kind": "duplicate_deliveries", "statement": "W-02 household H-02-000",
                         "source": {"table": "events", "row_count": 1, "ids": [1], "ids_truncated": False, "filter": ""}}]}
    main.db.run("INSERT INTO investigations(flag_id,version,status,source,pack,result,fallback_reason,created_sim,created_wall) "
                "VALUES(?,99,'DONE','rules',?,?,?,0,0)",
                (f["id"], json.dumps(leaked), json.dumps({"summary": "W-02"}), "W-02"))
    try:
        for who in ("S-2", "M-1"):
            body = c.get(f"/api/flags/{f['id']}/investigation", headers=h[who]).json()
            assert body["investigation"] is None and body["state"] == "none"
            assert "W-02" not in json.dumps(body) and "H-02" not in json.dumps(body)
        assert c.get(f"/api/flags/{f['id']}/investigation", headers=h["S-2"]).json()["regenerate"]["allowed"]
    finally:
        main.db.run("DELETE FROM investigations WHERE flag_id=? AND version=99", (f["id"],))


def test_direct_api_access_cannot_bypass_the_restriction(env):
    """Every supervisor-reachable read, plus the workflow response which returns the flag again."""
    c, h = env
    f = dup_flag("W-08")
    assert c.get(f"/api/flags/{f['id']}", headers=h["S-1"]).status_code == 404       # the other team does not own it
    for path in ("/api/state", "/api/metrics", "/api/outbox", "/api/feedback", "/api/rules", "/api/config-log",
                 f"/api/flags/{f['id']}", f"/api/flags/{f['id']}/investigation"):
        r = c.get(path, headers=h["S-2"])
        assert r.status_code == 200
        blob = json.dumps(r.json())
        assert not re.search(r"W-0[1-6]|H-0[1-6]-", blob), path
    moved = c.post(f"/api/flags/{f['id']}/transition", json={"to": "IN_REVIEW"}, headers=h["S-2"])
    assert moved.status_code == 200
    assert_hidden(moved.json(), f)


def test_same_team_metrics_labels_are_unchanged_and_manager_keeps_full_detail(env):
    c, h = env
    labels = [d["label"] for d in c.get("/api/metrics", headers=h["S-1"]).json()["accuracy"]["detail"]]
    assert any("W-04 and W-06" in x for x in labels)
    all_labels = json.dumps(c.get("/api/metrics", headers=h["M-1"]).json())
    assert "W-02 and W-08" in all_labels
    f = dup_flag("W-08")
    ev = c.get(f"/api/flags/{f['id']}", headers=h["M-1"]).json()["flag"]["evidence"]
    assert ev == json.loads(f["evidence"]) and len(ev["deliveries"]) == 2


def test_a_later_delivery_from_another_team_is_hidden_from_the_owning_team(env):
    """The flag stays with the team that first owned it; evidence added later from elsewhere is still foreign to it."""
    c, h = env
    f = dup_flag("W-06")
    ben = json.loads(f["evidence"])["beneficiary"]
    ts = json.loads(f["evidence"])["deliveries"][-1]["ts"] + 600
    main.db.run("INSERT INTO events(id,ts,received_ts,worker_id,kind,lat,lon,household_id,beneficiary_id,qty,status,cycle,extra) "
                "VALUES(990001,?,?,'W-11','DELIVERY',12.9111,77.6111,'H-11-009',?,1,'ADMINISTRATION_SUCCESS',1,'{}')", (ts, ts, ben))
    main.replay.engine.evaluate(main.replay.now(), rule_ids=["DUPLICATE_BENEFICIARY"])
    body = c.get(f"/api/flags/{f['id']}", headers=h["S-1"]).json()
    assert [d["worker"] for d in body["flag"]["evidence"]["deliveries"]] == ["W-04", "W-06"]
    assert body["flag"]["evidence"]["cross_team_match"] is True
    assert not re.search(r"W-11|H-11-|12\.9111|990001", json.dumps(body))
    inv = c.get(f"/api/flags/{f['id']}/investigation", headers=h["S-1"]).json()
    assert inv["investigation"] is None                 # built before the foreign record arrived: not served
    assert workflow.can_see(main.db.one("SELECT * FROM users WHERE id='S-1'"), dup_flag("W-06"))
