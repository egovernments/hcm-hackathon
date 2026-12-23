"""The whole way: engine -> Postgres -> Superset view and app service -> decision -> next day's penalty and AI facts."""
import copy
import json
import time
import uuid
from concurrent.futures import ThreadPoolExecutor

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
    monkeypatch.setenv("NBA_LOCAL", "1"); monkeypatch.setenv("HCM_TENANT_ID", "kb"); monkeypatch.delenv("HCM_BASE_URL", raising=False)
    with TestClient(app_api.app) as c:
        c.list = lambda place=FAC, who=ME, campaign="camp-1": c.post("/insights/v1/_search", json={"campaignNumber": campaign, "boundaryCode": place}, headers=who)
        c.cards = lambda **k: [{**card, "ruleId": card["rules"][0]["ruleId"], "ruleVersion": card["rules"][0]["ruleVersion"]} for card in c.list(**k).json()["insights"]]
        yield c


def decision(rec, kind, **k):
    return {"insightId": rec.get("insightId") or rec["id"], "decision": kind, **k}


def suggestion(rec, text, **k):
    return {"id": str(uuid.uuid4()), "insightId": rec.get("insightId") or rec["id"], "suggestion": text, **k}


def send(app, *items, who=ME):
    """Sends decisions and suggestions in this order. For each one: saved, or the code of the error."""
    got = [app.post(f"/insights/v1/{'decision' if 'decision' in x else 'suggestion'}/_create", json=x, headers=who) for x in items]
    return ["saved" if r.status_code == 200 else f"{r.status_code} {r.json()['Errors'][0]['code']}" for r in got]


def saved(pg, rule, day=DAY):
    return pg.execute("SELECT * FROM nba.action_list WHERE rule_id = %s AND day = %s", (rule, day)).fetchone()


def test_app_and_superset_read_the_same_rows(go, app, pg):
    assert go(HARD)["actions"] == 2
    got = app.list().json()
    assert got["campaignDay"] == 3 and abs(got["generatedAt"] / 1000 - time.time()) < 60
    table = pg.execute('SELECT "Severity", "Issue", "Action for tomorrow" FROM nba.action_list ORDER BY rank').fetchall()
    assert [(r["severity"].lower(), r["issue"], r["action"]) for r in got["insights"]] == [tuple(r.values()) for r in table] and len(table) == 2
    assert [tuple(r.values()) for r in pg.execute('SELECT severity_rank, "Team", "Locality" FROM nba.action_list ORDER BY rank').fetchall()] == [(2, "", "Old Town"), (3, "Team aaaaaaaa", FAC + "_1")]
    assert tuple(pg.execute("SELECT target, given, coverage FROM nba.facility_list").fetchone().values()) == (400, 200, 50)
    assert app.get("/health").json() == {"status": "UP"}


def test_tenant_and_areas_above_the_facility_are_saved(go, pg):
    go(HARD)
    q = "SELECT DISTINCT tenant_id, level_two_code, level_three_code, level_four_code, level_five_code FROM nba."
    assert [tuple(r.values()) for t in ("action_list", "facility_list") for r in pg.execute(q + t).fetchall()] == [("kb", "IN_X", "IN_X_1", "IN_X_1_1", FAC)] * 2


def test_solved_problem_disappears_and_the_facility_stays(go, app, pg):
    go(HARD)
    go(data())
    assert app.cards() == [] and "No important problem" in pg.execute("SELECT summary FROM nba.facility_list").fetchone()["summary"]
    assert pg.execute("SELECT (SELECT count(*) FROM nba.action_list) AS a, (SELECT count(*) FROM nba.facility_list) AS f, (SELECT count(*) FROM nba.run) AS r").fetchone() == {"a": 0, "f": 1, "r": 2}


def test_answers_are_saved_once_and_bad_ones_are_refused(go, app, pg):
    go(HARD)
    a, b = app.cards()
    items = [decision(a, "ACCEPTED", reason="not needed"), decision(b, "REJECTED"), decision(b, "REJECTED", reasonCode="OTHER", reason=" "), decision({"id": str(uuid.uuid4())}, "ACCEPTED"), decision(b, "REJECTED", reason=" Too far ")]
    assert send(app, *items) == ["saved", "400 REASON_REQUIRED", "400 REASON_REQUIRED", "404 INSIGHT_NOT_FOUND", "saved"]
    assert send(app, items[0], items[4], decision(a, "REJECTED", reason="No"), decision(b, "REJECTED", reason="Other words")) == ["saved", "saved", "409 ALREADY_DECIDED", "409 ALREADY_DECIDED"]      # the same again is safe, another answer is not
    assert send(app, items[0], who={}) == ["401 UNAUTHORIZED"]
    assert send(app, decision(b, "CHANGED"), decision({"id": "x"}, "ACCEPTED"), decision(b, "REJECTED", reason="x" * 1001)) == ["400 INVALID_REQUEST"] * 3
    got = app.post("/insights/v1/decision/_create", json=items[4], headers=ME).json()["decision"]
    assert abs(got.pop("decidedAt") / 1000 - time.time()) < 60 and got == {"insightId": b["id"], "ruleId": b["ruleId"], "ruleVersion": 1, "decision": "REJECTED", "reason": "Too far"}
    rows = pg.execute("SELECT decision, final_action, reason_code, reason, decided_by FROM nba.penalty_input ORDER BY decision").fetchall()
    assert [tuple(r.values()) for r in rows] == [("ACCEPTED", a["action"], None, None, "supervisor-1"), ("REJECTED", None, None, "Too far", "supervisor-1")]


def test_a_supervisor_answers_each_version_of_a_rule_once(go, app, pg):
    rule = lambda: next(r for c in app.cards() for r in c["rules"] if r["ruleId"] == "COVERAGE_BELOW_PLAN")
    go(SLOW, "2026-02-13")
    assert rule()["decision"] is None and send(app, decision(rule(), "ACCEPTED")) == ["saved"]
    go(SLOW, DAY)
    assert rule()["decision"] == "ACCEPTED"                                 # the next day the buttons stay away
    assert send(app, decision(rule(), "REJECTED", reasonCode="NO_RESOURCES")) == ["409 ALREADY_DECIDED"]                    # and the answer is final
    assert send(app, decision(rule(), "REJECTED", reasonCode="NO_RESOURCES"), who={"X-User-Id": "supervisor-2"}) == ["saved"]      # another supervisor has an own answer
    new = copy.deepcopy(RULES)
    new["rules"][1].update(version=2, planOfAction="Meet the teams at 07:00.")
    go(SLOW, DAY, new)
    assert (rule()["ruleVersion"], rule()["decision"]) == (2, None) and send(app, decision(rule(), "REJECTED", reasonCode="NO_RESOURCES")) == ["saved"]
    assert len(pg.execute("SELECT * FROM nba.decision").fetchall()) == 3


def test_two_answers_at_the_same_moment_save_one(go, app, pg):
    go(SLOW)
    rec = app.cards()[0]
    with ThreadPoolExecutor(2) as two:
        got = sorted(x[0] for x in two.map(lambda d: send(app, d), [decision(rec, "ACCEPTED"), decision(rec, "REJECTED", reason="No")]))
    assert got == ["409 ALREADY_DECIDED", "saved"] and len(pg.execute("SELECT * FROM nba.decision").fetchall()) == 1


def test_one_community_or_the_whole_facility(go, app):
    assert app.list().json() == {"campaignDay": None, "generatedAt": None, "insights": []}      # no list yet
    go(HARD)
    assert [c["ruleId"] for c in app.cards()] == ["COVERAGE_BELOW_PLAN", "MANY_ENTRIES_PER_MINUTE"] and [c["ruleId"] for c in app.cards(place=FAC + "_1")] == ["MANY_ENTRIES_PER_MINUTE"]
    assert (app.list(place="ELSEWHERE_1").status_code, app.list(place="ELSEWHERE_1").json()["Errors"][0]["code"]) == (404, "BOUNDARY_NOT_FOUND")
    go(data(), "2026-02-13")                                                # a run of an earlier day does not replace the newest list
    assert app.list().json()["campaignDay"] == 3


def test_suggestions_come_after_the_answer_and_reach_the_engine(go, app, pg):
    go(SLOW, "2026-02-13")
    rec = app.cards()[0]
    first = suggestion(rec, "Send a boat")
    assert send(app, first, decision(rec, "ACCEPTED"), first, first, suggestion(rec, "  ")) == ["409 DECISION_REQUIRED", "saved", "saved", "saved", "400 INVALID_REQUEST"]
    assert send(app, {**first, "suggestion": "Another text"}) == ["400 INVALID_REQUEST"]      # one id is one suggestion
    assert send(app, {k: v for k, v in suggestion(rec, "Send a boat").items() if k != "id"}) == ["saved"]      # the contract sends no id
    go(SLOW, DAY)
    later = app.cards()[0]
    assert send(app, suggestion(later, "Go by foot"), suggestion(later, "Go at sunset")) == ["saved", "saved"]      # no new answer is needed on the next day
    rows = pg.execute("SELECT day, decision, final_action, decided_by FROM nba.penalty_input WHERE rule_id = 'COVERAGE_BELOW_PLAN' ORDER BY day").fetchall()
    assert [tuple(r.values())[1:] for r in rows] == [("ACCEPTED", "Send a boat", "supervisor-1"), ("SUGGESTED", "Go at sunset", "supervisor-1")]      # the newest one counts
    for table in ("decision", "suggestion"):
        with pytest.raises(psycopg.errors.RaiseException, match=f"nba.{table} cannot be changed"):
            pg.execute(f"DELETE FROM nba.{table}")


def test_two_supervisors_of_one_facility_both_count(go, app, pg):
    go(SLOW, "2026-02-13")
    rec = app.cards()[0]
    for who in ("a", "b"):
        assert send(app, decision(rec, "REJECTED", reasonCode="UNSUITABLE_ACTION"), who={"X-User-Id": who}) == ["saved"]
    see = lambda who: [r["decision"] for c in app.cards(who={"X-User-Id": who}) for r in c["rules"]]
    assert [see("a"), see("c")] == [["REJECTED"], [None]]                    # each one sees only the own answer
    assert go(SLOW, DAY)["feedback_rows"] == 2


def test_feedback_reaches_the_next_day(go, app, pg):
    go(SLOW, "2026-02-13")
    rec = next(r for r in app.cards() if r["ruleId"] == "COVERAGE_BELOW_PLAN")
    assert send(app, decision(rec, "REJECTED", reasonCode="UNSUITABLE_ACTION", reason="The river is high"), suggestion(rec, "Let two teams walk together")) == ["saved", "saved"]
    assert go(SLOW, DAY)["feedback_rows"] == 1
    sheet = pg.execute("SELECT sheet FROM nba.facility_day WHERE day = %s", (DAY,)).fetchone()["sheet"]
    ex = sheet["past_feedback"]["COVERAGE_BELOW_PLAN"]["examples"][0]
    assert (ex["reason"], ex["supervisor_suggests"], ex["decision"]) == ("The river is high", "Let two teams walk together", "rejected")
    before, now = saved(pg, "COVERAGE_BELOW_PLAN", "2026-02-13"), saved(pg, "COVERAGE_BELOW_PLAN")
    assert before["penalty"] == 2 and round(now["penalty"], 2) == 3.33 and now["days_in_a_row"] == 2 and now["priority"] == 100
    parts = now["score_parts"]
    assert parts["plans"][0]["suitability"] == 0.67 and parts["plans"][0]["leftOut"] == "supervisors find it unsuitable"
    assert go(SLOW, "2026-02-13")["feedback_rows"] == 0                  # a replay of the earlier day does not see later decisions


def test_edited_rules_keep_the_days_in_a_row(go, app):
    go(SLOW, "2026-02-13")
    edited = {**copy.deepcopy(RULES), "version": 99}
    edited["rules"][1]["planOfAction"] = "Meet the teams at 07:00."
    go(SLOW, DAY, edited)
    r = next(r for r in app.cards() if r["ruleId"] == "COVERAGE_BELOW_PLAN")
    assert (r["action"], r["daysFlagged"]) == ("Meet the teams at 07:00.", 2)
    edited["rules"][1]["params"]["min_target"] -= 1                          # a changed limit is a new question: count again
    go(SLOW, DAY, edited)
    assert next(r for r in app.cards() if r["ruleId"] == "COVERAGE_BELOW_PLAN")["daysFlagged"] == 1


def test_the_same_plan_on_the_next_day_costs_points(go, pg):
    waste = data(stock=[{"project_id": "p", "product": "AZT", "moved": 100, "wasted": 8, "short": 0}])
    got = []
    for day in ("2026-02-12", "2026-02-13", DAY):
        go(waste, day)
        r = saved(pg, "STOCK_WASTAGE", day)
        got.append((r["days_in_a_row"], r["penalty"]))
    assert got == [(1, 2), (2, 4), (3, 7)]


def test_supervisor_cannot_change_severity_or_that_days_list(go, app):
    go(HARD)
    before = app.cards()
    assert send(app, decision(before[0], "REJECTED", reasonCode="OTHER_PRIORITY", severity="low", action="Nothing"), suggestion(before[0], "Wait one day", severity="low")) == ["saved", "saved"]
    after = app.cards()
    assert [(r["severity"], r["action"]) for r in after] == [(r["severity"], r["action"]) for r in before] and after[0]["rules"][0]["decision"] == "REJECTED"


def test_other_campaign_of_the_same_type_learns_too(go, app):
    go(HARD, "2026-02-13")
    rec = app.cards()[0]
    send(app, decision(rec, "REJECTED", reasonCode="INACCURATE_EVIDENCE"))
    assert go(HARD, DAY, {**RULES, "campaignNumber": "camp-2"})["feedback_rows"] == 1
    assert go(HARD, DAY, {**RULES, "campaignNumber": "camp-3", "campaignType": "OTHER"})["feedback_rows"] == 0


def test_a_second_run_changes_only_what_nobody_answered(go, app, pg, results, monkeypatch):
    go(HARD)
    first, second = app.cards()
    send(app, decision(first, "ACCEPTED"))
    rows = store.output_rows
    monkeypatch.setattr(store, "output_rows", lambda *a: [{**r, "action": "new text"} for r in rows(*a)])       # as when the AI gives another text
    go(HARD)
    assert [(r["id"], r["action"]) for r in app.cards()] == [(first["id"], first["action"]), (second["id"], "new text")]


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
    new = {**copy.deepcopy(RULES), "version": 77, "rules": [{**r, "version": 7} for r in RULES["rules"]]}

    def learned(*a):
        now["rules"] = new
        return {"changed": 1}
    monkeypatch.setattr(run.campaigns, "rules", lambda campaign: (now["rules"], "mdms"))
    monkeypatch.setattr(run, "Mdms", lambda: None)
    monkeypatch.setattr(facts, "ClickHouse", lambda **k: None)
    monkeypatch.setattr(facts, "load", lambda *a: copy.deepcopy(HARD))
    monkeypatch.setattr("sys.argv", ["run", "--campaign", "camp-1", "--from", DAY, "--to", DAY, "--learn-model", "claude-opus-5-6"])
    versions = lambda: {r["rule_version"] for r in pg.execute("SELECT rule_version FROM nba.action_list").fetchall()}
    monkeypatch.setattr(run.learn, "learn", lambda *a: (_ for _ in ()).throw(PermissionError("read only")))
    run.main()
    assert versions() == {1} and "rules NOT changed: PermissionError" in capsys.readouterr().err
    monkeypatch.setattr(run.learn, "learn", learned)
    run.main()
    assert versions() == {7}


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
