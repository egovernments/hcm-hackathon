"""The whole way: engine -> Postgres -> Superset view and app service -> decision -> next day's penalty and AI facts."""
import copy
import json
import uuid

import psycopg
import pytest
from conftest import DAY, FAC, RULES, data, worker
from fastapi.testclient import TestClient

from engine import app_api, facts, run, store

HARD = data(given=200, worker_day=[worker(burst_minutes=6, burst_records=30)])
SLOW = data(given=150)            # below plan on day 2 and on day 3
ME = {"X-User-Id": "supervisor-1"}


@pytest.fixture
def go(results, monkeypatch):
    def f(d, day=DAY, rules=RULES):
        monkeypatch.setattr(facts, "load", lambda *a: {**copy.deepcopy(d), "facility_day": [{**d["facility_day"][0], "day": day}]})
        return run.run_day(None, results, rules, "file", day)
    return f


@pytest.fixture
def app(pg, monkeypatch):
    monkeypatch.setenv("NBA_LOCAL", "1")
    with TestClient(app_api.app) as c:
        c.list = lambda day=DAY: c.get("/nba/v1/recommendations", params={"campaignNumber": "camp-1", "day": day, "facility": FAC}, headers=ME)
        yield c


def decision(rec, kind, **k):
    return {"decisionId": str(uuid.uuid4()), "recommendationId": rec["recommendationId"], "decision": kind, "shownAction": rec["action"], "decidedAt": "2026-02-14T18:30:00+05:30", **k}


def test_app_and_superset_read_the_same_rows(go, app, pg):
    assert go(HARD)["actions"] == 2
    got = app.list().json()
    assert got["facilityName"] == "Old Town" and got["summary"].startswith("200 of 400 children") and got["facts"]["coverage"] == 50
    table = pg.execute('SELECT "Severity", "Issue", "Action for tomorrow" FROM nba.action_list ORDER BY rank').fetchall()
    assert [(r["severity"], r["issue"], r["action"]) for r in got["recommendations"]] == [tuple(r.values()) for r in table] and len(table) == 2
    assert [tuple(r.values()) for r in pg.execute('SELECT severity_rank, "Team", "Locality" FROM nba.action_list ORDER BY rank').fetchall()] == [(2, "", "Old Town"), (3, "aaaaaaaa", FAC + "_1")]
    assert tuple(pg.execute("SELECT target, given, coverage FROM nba.facility_list").fetchone().values()) == (400, 200, 50)
    assert app.get("/health").json() == {"status": "UP"}


def test_tenant_and_areas_above_the_facility_are_saved(go, pg):
    go(HARD)
    q = "SELECT DISTINCT tenant_id, level_two_code, level_three_code, level_four_code, level_five_code FROM nba."
    assert [tuple(r.values()) for t in ("action_list", "facility_list") for r in pg.execute(q + t).fetchall()] == [("kb", "IN_X", "IN_X_1", "IN_X_1_1", FAC)] * 2


def test_solved_problem_disappears_and_the_facility_stays(go, app, pg):
    go(HARD)
    go(data())
    assert app.list().json()["recommendations"] == [] and "No important problem" in app.list().json()["summary"]
    assert pg.execute("SELECT (SELECT count(*) FROM nba.action_list) AS a, (SELECT count(*) FROM nba.facility_list) AS f, (SELECT count(*) FROM nba.run) AS r").fetchone() == {"a": 0, "f": 1, "r": 2}


def test_decisions_are_saved_once_and_bad_ones_are_refused(go, app, pg):
    go(HARD)
    a, b = app.list().json()["recommendations"]
    items = [decision(a, "ACCEPTED"), decision(b, "CHANGED", finalAction="Phone first", reasonCode="OTHER", reason="Too far"), decision(b, "REJECTED", reason="no code"), decision(b, "REJECTED", reasonCode="OTHER"), decision({**a, "recommendationId": str(uuid.uuid4())}, "ACCEPTED")]
    say = lambda r: [x["status"] for x in r.json()]
    assert say(app.post("/nba/v1/decisions", json=items, headers=ME)) == ["saved", "saved", "error", "error", "error"]
    assert say(app.post("/nba/v1/decisions", json=items[:2], headers=ME)) == ["already saved", "already saved"]
    assert app.post("/nba/v1/decisions", json=items).status_code == 401
    rows = pg.execute("SELECT decision, final_action, reason_code, reason, decided_by FROM nba.penalty_input ORDER BY decision").fetchall()
    assert [tuple(r.values()) for r in rows] == [("ACCEPTED", a["action"], None, None, "supervisor-1"), ("CHANGED", "Phone first", "OTHER", "Too far", "supervisor-1")]


def test_feedback_reaches_the_next_day(go, app, pg):
    go(SLOW, "2026-02-13")
    rec = next(r for r in app.list("2026-02-13").json()["recommendations"] if r["ruleId"] == "COVERAGE_BELOW_PLAN")
    app.post("/nba/v1/decisions", json=[decision(rec, "REJECTED", reasonCode="UNSUITABLE_ACTION", reason="The river is high", finalAction="Two teams walked together")], headers=ME)
    assert go(SLOW, DAY)["feedback_rows"] == 1
    sheet = pg.execute("SELECT sheet FROM nba.facility_day WHERE day = %s", (DAY,)).fetchone()["sheet"]
    ex = sheet["past_feedback"]["COVERAGE_BELOW_PLAN"]["examples"][0]
    assert (ex["reason"], ex["supervisor_did"], ex["decision"]) == ("The river is high", "Two teams walked together", "rejected")
    now = next(r for r in app.list().json()["recommendations"] if r["ruleId"] == "COVERAGE_BELOW_PLAN")
    assert rec["penalty"] == 2 and now["penalty"] == 3.33 and now["daysInARow"] == 2 and now["priority"] == 100
    parts = pg.execute("SELECT score_parts FROM nba.action_list WHERE day = %s AND rule_id = 'COVERAGE_BELOW_PLAN'", (DAY,)).fetchone()["score_parts"]
    assert parts["plans"][0]["suitability"] == 0.67 and parts["plans"][0]["leftOut"] == "supervisors find it unsuitable"
    assert go(SLOW, "2026-02-13")["feedback_rows"] == 0                  # a replay of the earlier day does not see later decisions


def test_edited_rules_keep_the_days_in_a_row(go, app):
    go(SLOW, "2026-02-13")
    edited = {**copy.deepcopy(RULES), "version": 99}
    edited["rules"][1]["planOfAction"] = "Meet the teams at 07:00."
    go(SLOW, DAY, edited)
    r = next(r for r in app.list().json()["recommendations"] if r["ruleId"] == "COVERAGE_BELOW_PLAN")
    assert (r["action"], r["daysInARow"]) == ("Meet the teams at 07:00.", 2)
    edited["rules"][1]["params"]["min_target"] -= 1                          # a changed limit is a new question: count again
    go(SLOW, DAY, edited)
    assert next(r for r in app.list().json()["recommendations"] if r["ruleId"] == "COVERAGE_BELOW_PLAN")["daysInARow"] == 1


def test_the_same_plan_on_the_next_day_costs_points(go, app):
    waste = data(stock=[{"project_id": "p", "product": "AZT", "moved": 100, "wasted": 8, "short": 0}])
    got = []
    for day in ("2026-02-12", "2026-02-13", DAY):
        go(waste, day)
        got += [(r["daysInARow"], r["penalty"]) for r in app.list(day).json()["recommendations"] if r["ruleId"] == "STOCK_WASTAGE"]
    assert got == [(1, 2), (2, 4), (3, 7)]


def test_supervisor_cannot_change_severity_or_that_days_list(go, app):
    go(HARD)
    before = app.list().json()["recommendations"]
    send = lambda **k: app.post("/nba/v1/decisions", json=[decision(before[0], "CHANGED", reasonCode="OTHER_PRIORITY", finalSeverity="low", **k)], headers=ME).json()[0]["status"]
    assert [send(), send(finalAction="Wait one day")] == ["error", "saved"]
    after = app.list().json()["recommendations"]
    assert [(r["severity"], r["action"], r["rank"]) for r in after] == [(r["severity"], r["action"], r["rank"]) for r in before] and after[0]["finalAction"] == "Wait one day"


def test_other_campaign_of_the_same_type_learns_too(go, app):
    go(HARD, "2026-02-13")
    rec = app.list("2026-02-13").json()["recommendations"][0]
    app.post("/nba/v1/decisions", json=[decision(rec, "REJECTED", reasonCode="INACCURATE_EVIDENCE")], headers=ME)
    assert go(HARD, DAY, {**RULES, "campaignNumber": "camp-2"})["feedback_rows"] == 1
    assert go(HARD, DAY, {**RULES, "campaignNumber": "camp-3", "campaignType": "OTHER"})["feedback_rows"] == 0


def test_a_second_run_changes_only_what_nobody_answered(go, app, pg, results, monkeypatch):
    go(HARD)
    first, second = app.list().json()["recommendations"]
    app.post("/nba/v1/decisions", json=[decision(first, "ACCEPTED")], headers=ME)
    rows = store.output_rows
    monkeypatch.setattr(store, "output_rows", lambda *a: [{**r, "action": "new text"} for r in rows(*a)])       # as when the AI gives another text
    go(HARD)
    assert [(r["recommendationId"], r["action"]) for r in app.list().json()["recommendations"]] == [(first["recommendationId"], first["action"]), (second["recommendationId"], "new text")]


def test_a_failed_run_keeps_the_last_good_list(go, app, pg, monkeypatch):
    go(HARD)
    before = app.list().json()
    with pytest.raises(RuntimeError, match="no delivery records"):
        go(data(area_day=[]))
    monkeypatch.setattr(store.Results, "log", lambda self, run, status, *a, log=store.Results.log, **k: 1 / 0 if status == "success" else log(self, run, status, *a, **k))
    with pytest.raises(ZeroDivisionError):                              # breaks after all rows are written: the whole step is taken back
        go(data())
    assert app.list().json() == before
    assert [r["status"] for r in pg.execute("SELECT status FROM nba.run ORDER BY finished_at").fetchall()] == ["success", "failed", "failed"]


def test_without_postgres_the_job_fails_with_the_first_error(results, monkeypatch):
    monkeypatch.setattr(facts, "load", lambda *a: copy.deepcopy(HARD))
    results.pg.close()
    with pytest.raises(psycopg.OperationalError, match="closed"):
        run.run_day(None, results, RULES, "file", DAY)


def test_live_run_knows_that_the_day_is_not_complete(results, monkeypatch):
    from datetime import datetime, timedelta
    from zoneinfo import ZoneInfo
    seen, today = [], datetime.now(ZoneInfo("Asia/Kolkata")).date()
    monkeypatch.setattr(facts, "load", lambda s, r, day, as_of: seen.append((day, as_of)) or copy.deepcopy(HARD))
    for d in (today, today - timedelta(days=1), today - timedelta(days=2)):
        run.run_day(None, results, {**RULES, "startDate": str(today - timedelta(days=3))}, "file", str(d))
    assert [bool(a) for _, a in seen] == [True, True, False]


def test_the_job_learns_first_and_a_failed_learning_never_stops_the_list(pg, monkeypatch, capsys):
    now = {"rules": RULES}
    new = {**copy.deepcopy(RULES), "version": 77}

    def learned(*a):
        now["rules"] = new
        return {"changed": 1}
    monkeypatch.setattr(run.ruleset, "from_mdms", lambda campaign: now["rules"])
    monkeypatch.setattr(run, "Mdms", lambda: None)
    monkeypatch.setattr(facts, "ClickHouse", lambda **k: None)
    monkeypatch.setattr(facts, "load", lambda *a: copy.deepcopy(HARD))
    monkeypatch.setattr("sys.argv", ["run", "--campaign", "camp-1", "--from", DAY, "--to", DAY, "--learn-model", "claude-opus-5-6"])
    versions = lambda: {r["rule_version"] for r in pg.execute("SELECT rule_version FROM nba.action_list").fetchall()}
    monkeypatch.setattr(run.learn, "learn", lambda *a: (_ for _ in ()).throw(PermissionError("read only")))
    run.main()
    assert versions() == {RULES["version"]} and "rules NOT changed: PermissionError" in capsys.readouterr().err
    monkeypatch.setattr(run.learn, "learn", learned)
    run.main()
    assert versions() == {77}


def test_solved_is_only_said_when_the_rule_was_checked_again(go, pg):
    """A problem that is not on the next list is solved only if that list covers a newer day."""
    solved = lambda: {r["rule_id"]: r["solved_next_day"] for r in pg.execute("SELECT rule_id, solved_next_day FROM nba.penalty_input WHERE day = '2026-02-13'").fetchall()}
    checked = lambda day, **k: pg.execute("UPDATE nba.facility_day SET checked = checked || %s WHERE day = %s", (json.dumps(k), day))
    go(SLOW, "2026-02-13")
    assert solved() == {"COVERAGE_BELOW_PLAN": None}                          # no later list yet
    go(data(), DAY)
    assert solved() == {"COVERAGE_BELOW_PLAN": True}
    checked(DAY, COVERAGE_BELOW_PLAN="2026-02-13")                            # the 17:00 list of the next day: coverage only up to the day before
    assert solved() == {"COVERAGE_BELOW_PLAN": None}
    go(SLOW, "2026-02-15")
    assert solved() == {"COVERAGE_BELOW_PLAN": False}                         # the day after shows that it is still there
    pg.execute("UPDATE nba.facility_day SET checked = checked - 'COVERAGE_BELOW_PLAN'")      # switched off, or teams have not synced
    assert solved() == {"COVERAGE_BELOW_PLAN": None}
