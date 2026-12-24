"""Campaign -> team -> worker totals: right numbers, right audience, and a damaged file is never half used."""
import json
import os
import threading
import time

import pytest
from fastapi.testclient import TestClient

from app import config as C
from app import main
from app.campaign_ai import build_pack
from app.campaigns import ALL_RULES, Snapshot, _spread
from db_support import login
from helpers import build_main_day

RULES = ["ODD_HOURS", "RATE", "DUPLICATE_BENEFICIARY"]


def snapshot(**over):
    # district, team, worker, deliveries, odd hours, rate, duplicate. Worker 1 worked in two teams. Team 3 is too small to be listed.
    rows = [[1, 1, w, 100, 2, 0, 0] for w in range(1, 7)] + [[2, 2, 1, 100, 1, 0, 0]] + [[2, 2, w, 50, 0, 0, 2] for w in range(7, 13)]
    rows += [[2, 2, 13, 200, 0, 3, 0], [3, 3, 14, 400, 7, 0, 0], [3, 3, 15, 0, 0, 0, 2]]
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
    # 20 odd hours, 14 duplicates; the 3 of RATE are few and are not in the total either.
    assert (c["workers"], c["deliveries"], c["flags"], c["teams"], c["source"]) == (15, 1600, 34, 3, "hcm")
    assert [{k: p[k] for k in ("rule_id", "count", "workers", "workers_pct", "per_1000")} for p in c["problems"]] == [
        {"rule_id": "ODD_HOURS", "count": 20, "workers": 7, "workers_pct": 46.7, "per_1000": 12.5},
        {"rule_id": "DUPLICATE_BENEFICIARY", "count": 14, "workers": 7, "workers_pct": 46.7, "per_1000": 8.75},
        {"rule_id": "RATE", "count": None, "workers": None, "workers_pct": None, "per_1000": None}]
    assert set(c["not_checked"]) == set(ALL_RULES) - set(RULES)
    assert [(t["id"], t["flags"]) for t in c["team_list"]] == [("T1", 12), ("T2", 12)] and c["teams_hidden"] == 1


def test_no_real_worker_or_small_team_or_small_count_is_ever_sent(env, real):
    pages = [get(env, "M-1", p) for p in ("/real-1", "/real-1/teams/T1", "/real-1/teams/T2", *(f"/real-1/problems/{r}" for r in RULES))]
    listed = [x for x in get(env, "M-1", "")["campaigns"] if x["source"] == "hcm"]

    def walk(x):
        if isinstance(x, dict):
            for k, v in x.items():
                if k in ("count", "flagged_workers", "half_from") or (k == "workers" and not isinstance(v, list)):
                    assert v is None or v == 0 or v >= 5, (k, v)
                yield from walk(v)
            if x.get("count", 0) is None:
                assert x.get("per_1000") is None and x.get("workers_pct") is None       # the count could be worked out from these
        elif isinstance(x, list):
            for v in x:
                yield from walk(v)
        else:
            yield x

    for page in pages + listed:
        assert not any(isinstance(v, str) and v.startswith("Worker ") for v in walk(page)), "a single worker"
    assert "T3" not in json.dumps([p.get("team_list", []) + p.get("top_teams", []) for p in pages])
    assert all(p.get("worker_list", []) == [] == p.get("top_workers", []) for p in pages)
    get(env, "M-1", "/real-1/teams/T3", 404)                    # not by typing the address either


def test_the_simulated_campaign_still_names_who_to_speak_to(env):
    c = demo(env, "M-1")
    assert c["teams_hidden"] == 0 and any(p["count"] < 5 for p in c["problems"] if p["count"] is not None)
    assert get(env, "M-1", f"/{C.CAMPAIGN_ID}/teams/T-SOUTH")["worker_list"]


def test_the_ai_gets_no_small_count(env, real):
    problems = [main.campaign_totals.problem("real-1", r, [], True) for r in RULES]
    text = " ".join(f["statement"] for f in build_pack(main.campaign_totals.campaign("real-1", [], True), problems)["facts"])
    assert "None" not in text and "Fewer than 5 flags" in text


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
    assert (p["count"], p["workers"], p["flagged_workers"], p["per_1000"], p["pattern"], p["rounds"]) == (14, 15, 7, 8.75, "too_few", [])
    assert [(t["id"], t["count"]) for t in p["top_teams"]] == [("T2", 12)] and p["teams_hit"] == 1
    one = get(env, "M-1", "/real-1/problems/ODD_HOURS")
    assert [(a["name"], a["count"], a["per_1000"]) for a in one["areas"]] == [("District 1", 12, 20.0), ("District 3", 7, 17.5), ("District 2", None, None)]
    few = get(env, "M-1", "/real-1/problems/RATE")
    assert (few["count"], few["per_1000"], few["flagged_workers"], few["top_teams"]) == (None, None, None, [])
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
    assert [(r["id"], r["name"], r["count"]) for r in get(env, "M-1", "/a/problems/ODD_HOURS")["rounds"]] == [("a", "Round 1", 20), ("b", "Round 2", 20)]
    assert get(env, "M-1", "/c/problems/ODD_HOURS")["rounds"] == [] == get(env, "M-1", "/d/problems/ODD_HOURS")["rounds"]


def test_workers_with_any_flag_are_counted_once(env, real):
    assert get(env, "M-1", "/real-1")["flagged_workers"] == 15
