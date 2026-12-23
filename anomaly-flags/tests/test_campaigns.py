"""Campaign -> team -> worker totals: right numbers, right audience, and a damaged file is never half used."""
import json
import os
import threading
import time

import pytest
from fastapi.testclient import TestClient

from app import config as C
from app import main
from app.campaigns import ALL_RULES, Snapshot, _spread
from db_support import login
from helpers import build_main_day

RULES = ["ODD_HOURS", "RATE", "DUPLICATE_BENEFICIARY"]


def snapshot(**over):
    # district, team, worker, deliveries, odd hours, rate, duplicate. Worker 1 worked in two teams.
    rows = [[1, 1, 1, 100, 4, 0, 1], [1, 1, 2, 300, 0, 0, 0], [2, 2, 1, 100, 1, 0, 0], [2, 2, 3, 500, 0, 2, 9]]
    c = {"id": "real-1", "name": "Real one", "type": "Deworming", "start": "2026-02-01", "end": "2026-03-01", "rows": rows}
    return {"format": 1, "data_class": "hcm_snapshot", "taken": "2026-12-24T10:00:00+05:30", "rules": RULES, "campaigns": [c], **over}


@pytest.fixture(scope="module")
def env():
    build_main_day(main)
    c = TestClient(main.app)
    return c, {u: login(c, u) for u in ("S-1", "S-2", "M-1")}


@pytest.fixture
def real(tmp_path, monkeypatch):
    p = tmp_path / "hcm.json"
    p.write_text(json.dumps(snapshot()), encoding="utf-8")
    monkeypatch.setattr(C, "HCM_SNAPSHOT", str(p))
    return p


def get(env, who, path, code=200):
    r = env[0].get(f"/api/campaigns{path}", headers=env[1][who])
    assert r.status_code == code, r.text
    return r.json()


def demo(env, who):
    return get(env, who, f"/{C.CAMPAIGN_ID}")


def test_sign_in_is_required(env):
    for path in ("", "/x", "/x/teams/y"):
        assert env[0].get(f"/api/campaigns{path}").status_code == 401


def test_demo_totals_match_the_flags_table(env):
    c = demo(env, "M-1")
    rows = main.db.all("SELECT rule_id, team_id, worker_id FROM flags WHERE status NOT IN ('DISMISSED','SUPERSEDED')")
    assert c["source"] == "demo" and c["flags"] == len(rows) == sum(t["flags"] for t in c["team_list"])
    assert {p["rule_id"]: p["count"] for p in c["problems"]} == {r: sum(x["rule_id"] == r for x in rows) for r in {x["rule_id"] for x in rows}}
    assert c["deliveries"] == main.db.one("SELECT COUNT(*) n FROM events WHERE kind='DELIVERY'")["n"]
    assert c["not_checked"] == []
    for t in c["team_list"]:
        d = get(env, "M-1", f"/{C.CAMPAIGN_ID}/teams/{t['id']}")
        ids = [f["id"] for w in d["worker_list"] for f in w["flags"]]
        assert len(ids) == len(set(ids)) == t["flags"] == d["flags"]


def test_dismissed_and_superseded_flags_are_left_out(env):
    before = demo(env, "M-1")["flags"]
    a, b = main.db.all("SELECT id, status FROM flags WHERE status='OPEN' LIMIT 2")
    try:
        main.db.run("UPDATE flags SET status='DISMISSED' WHERE id=?", (a["id"],))
        main.db.run("UPDATE flags SET status='SUPERSEDED' WHERE id=?", (b["id"],))
        assert demo(env, "M-1")["flags"] == before - 2
    finally:
        for f in (a, b):
            main.db.run("UPDATE flags SET status=? WHERE id=?", (f["status"], f["id"]))


def test_a_supervisor_sees_only_their_own_team_and_no_real_campaign(env, real):
    for who in ("S-1", "S-2"):
        own = {t["id"] for t in main.db.all("SELECT id FROM teams WHERE supervisor_id=?", (who,))}
        other = {t["id"] for t in main.db.all("SELECT id FROM teams")} - own
        listing = get(env, who, "")
        assert [c["id"] for c in listing["campaigns"]] == [C.CAMPAIGN_ID] and listing["hcm_taken"] is None
        c = demo(env, who)
        assert {t["id"] for t in c["team_list"]} == own
        assert c["workers"] == main.db.one("SELECT COUNT(*) n FROM workers WHERE team_id=?", (next(iter(own)),))["n"]
        for t in other:
            get(env, who, f"/{C.CAMPAIGN_ID}/teams/{t}", 404)
        get(env, who, "/real-1", 404)
        get(env, who, "/real-1/teams/T1", 404)


def test_real_campaign_numbers(env, real):
    assert [c["id"] for c in get(env, "M-1", "")["campaigns"]] == [C.CAMPAIGN_ID, "real-1"]
    c = get(env, "M-1", "/real-1")
    assert (c["workers"], c["deliveries"], c["flags"], c["teams"], c["source"]) == (3, 1000, 17, 2, "hcm")
    assert [{k: p[k] for k in ("rule_id", "count", "workers", "workers_pct", "per_1000")} for p in c["problems"]] == [
        {"rule_id": "DUPLICATE_BENEFICIARY", "count": 10, "workers": 2, "workers_pct": 66.7, "per_1000": 10.0},
        {"rule_id": "ODD_HOURS", "count": 5, "workers": 1, "workers_pct": 33.3, "per_1000": 5.0},
        {"rule_id": "RATE", "count": 2, "workers": 1, "workers_pct": 33.3, "per_1000": 2.0}]
    assert set(c["not_checked"]) == set(ALL_RULES) - set(RULES)
    assert [(t["id"], t["flags"]) for t in c["team_list"]] == [("T2", 12), ("T1", 5)]
    t = get(env, "M-1", "/real-1/teams/T2")
    assert [(w["id"], w["total"], w["flags"]) for w in t["worker_list"]] == [("Worker 3", 11, []), ("Worker 1", 1, [])]


def test_unknown_campaign_or_team_is_not_found(env, real):
    get(env, "M-1", "/nope", 404)
    get(env, "M-1", "/real-1/teams/T9", 404)


def bad_row(value):
    d = snapshot()
    d["campaigns"][0]["rows"][0][2] = value
    return json.dumps(d)


@pytest.mark.parametrize("text", [
    "", "[]", "{", json.dumps(snapshot(format=2)), json.dumps(snapshot(data_class="synthetic")), json.dumps(snapshot(rules=["MADE_UP"])),
    json.dumps(snapshot(rules=RULES[:2])), bad_row("some.person"), bad_row(-1), bad_row(True), bad_row(None),
    json.dumps(snapshot(campaigns=snapshot()["campaigns"] * 2)), json.dumps(snapshot()).replace("real-1", C.CAMPAIGN_ID)])
def test_a_damaged_file_is_refused_whole_and_the_demo_still_works(env, real, text):
    real.write_text(text, encoding="utf-8")
    out = get(env, "M-1", "")
    assert [c["id"] for c in out["campaigns"]] == [C.CAMPAIGN_ID]
    assert out["hcm_error"] == "The HCM totals file could not be read"


def test_no_file_is_normal_and_a_new_file_is_picked_up(tmp_path):
    p = tmp_path / "later.json"
    s = Snapshot(p)
    assert s.load() == (None, None)
    p.write_text(json.dumps(snapshot()), encoding="utf-8")
    assert list(s.load()[0]["campaigns"]) == ["real-1"]
    p.write_text("{", encoding="utf-8")
    os.utime(p, (1, 1))
    assert s.load()[0] is None and s.load()[1]


def test_a_reset_during_a_clock_tick_does_not_release_the_whole_day():
    """The tick used to read the time before it waited for the lock a reset holds, then ran the whole day with the old time."""
    build_main_day(main)
    r = main.replay
    with main.db.lock:
        r.speed = 1
        t = threading.Thread(target=r.tick)
        t.start()
        time.sleep(0.3)             # the tick is now waiting for the lock
        r.reset(1)
    t.join(10)
    assert not t.is_alive()
    assert main.db.one("SELECT COUNT(*) n FROM flags")["n"] == 0


# ---- where a problem sits
def rows(counts, areas=None):
    """One worker per number, 100 deliveries each."""
    return [{"id": f"w{i}", "area": (areas or ["A"] * len(counts))[i], "team": "T", "team_name": "T", "deliveries": 100, "counts": {"RATE": n} if n else {}}
            for i, n in enumerate(counts)]


AREAS = [f"D{i % 10}" for i in range(200)]          # ten areas of twenty workers


@pytest.mark.parametrize("counts, pattern", [
    ([29] + [0] * 199, "too_few"),
    ([30] + [0] * 199, "few_workers"),
    ([1] * 100 + [0] * 100, "most_workers"),
    ([1] * 80 + [0] * 120, "spread"),
    ([5 if i % 10 < 2 else 0 for i in range(200)], "few_areas"),
])
def test_where_a_problem_sits(counts, pattern):
    assert _spread(rows(counts, AREAS), "RATE")["pattern"] == pattern


def test_half_of_the_flags_and_the_areas_that_stand_out():
    s = _spread(rows([5 if i % 10 < 2 else 0 for i in range(200)], AREAS), "RATE")
    assert s["half_from"] == 20
    assert [(a["name"], a["per_1000"]) for a in s["areas"] if a["high"]] == [("D0", 50.0), ("D1", 50.0)]
    assert sum(a["count"] for a in s["areas"]) == 200
    assert not any(a["high"] for a in _spread(rows([40, 0], ["A", "B"]), "RATE")["areas"])      # two areas are not a pattern


def test_one_problem_adds_up_and_follows_access(env, real):
    p = get(env, "M-1", "/real-1/problems/DUPLICATE_BENEFICIARY")
    assert (p["count"], p["workers"], p["flagged_workers"], p["per_1000"], p["pattern"], p["rounds"]) == (10, 3, 2, 10.0, "too_few", [])
    assert [(t["id"], t["count"]) for t in p["top_teams"]] == [("T2", 9), ("T1", 1)]
    assert [(w["id"], w["count"], w["deliveries"]) for w in p["top_workers"]] == [("Worker 3", 9, 500), ("Worker 1", 1, 200)]
    one = get(env, "M-1", "/real-1/problems/ODD_HOURS")
    assert (one["count"], one["flagged_workers"]) == (5, 1)       # worker 3 has flags too, but not of this kind
    get(env, "M-1", "/real-1/problems/GEOFENCE", 404)           # not checked there, so no page that could be read as "none"
    get(env, "M-1", "/real-1/problems/NOPE", 404)
    get(env, "S-1", "/real-1/problems/ODD_HOURS", 404)
    assert env[0].get("/api/campaigns/real-1/problems/ODD_HOURS").status_code == 401
    for who in ("S-1", "S-2"):
        own = {w["id"] for w in main.db.all("SELECT w.id FROM workers w JOIN teams t ON t.id=w.team_id WHERE t.supervisor_id=?", (who,))}
        for q in demo(env, who)["problems"]:
            d = get(env, who, f"/{C.CAMPAIGN_ID}/problems/{q['rule_id']}")
            assert {w["id"] for w in d["top_workers"]} <= own and d["count"] == q["count"]


def test_rounds_compare_only_the_same_campaign(env, real):
    base = snapshot()["campaigns"][0]
    named = [("b", "Azt, round 2", "2026-02-01"), ("a", "Azt, round 1", "2025-02-01"), ("c", "Other, round 1", "2025-02-01"), ("d", "Azt", "2025-01-01")]
    real.write_text(json.dumps(snapshot(campaigns=[{**base, "id": i, "name": n, "start": s} for i, n, s in named])), encoding="utf-8")
    assert [(r["id"], r["name"], r["count"]) for r in get(env, "M-1", "/a/problems/ODD_HOURS")["rounds"]] == [("a", "Round 1", 5), ("b", "Round 2", 5)]
    assert get(env, "M-1", "/c/problems/ODD_HOURS")["rounds"] == [] == get(env, "M-1", "/d/problems/ODD_HOURS")["rounds"]


def test_workers_with_any_flag_are_counted_once(env, real):
    assert get(env, "M-1", "/real-1")["flagged_workers"] == 2
