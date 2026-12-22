"""The whole way: engine -> ClickHouse -> Kafka message -> app service -> decision -> next day's penalty and AI facts."""
import copy
import json
import os
import threading
import time
import uuid

import pytest
from conftest import DAY, FAC, RULES, data, worker
from engine import app_api, facts, publish, run
from fastapi.testclient import TestClient

HARD = data(given=200, worker_day=[worker(burst_minutes=6, burst_records=30)])
SLOW = data(given=150)            # below plan on day 2 and on day 3
ME = {"X-User-Id": "supervisor-1"}


@pytest.fixture
def go(ch, pg, monkeypatch):
    """Runs one day and hands the messages to the app service, as Kafka does."""
    def f(d, day=DAY, rules=RULES):
        sent = []
        monkeypatch.setattr(facts, "load", lambda *a: {**copy.deepcopy(d), "facility_day": [{**d["facility_day"][0], "day": day}]})
        out = run.run_day(None, ch, rules, "file", day, send=sent.extend, pg_url=os.environ["NBA_PG"])
        for _, m in sent:
            app_api.save_message(pg, json.loads(json.dumps(m)))
        return out, sent
    return f


@pytest.fixture
def app(pg, monkeypatch):
    monkeypatch.setenv("NBA_LOCAL", "1")
    monkeypatch.delenv("KAFKA_BOOTSTRAP", raising=False)
    with TestClient(app_api.app) as c:
        c.list = lambda day=DAY: c.get("/nba/v1/recommendations", params={"campaignNumber": "camp-1", "day": day, "facility": FAC}, headers=ME)
        yield c


def decision(rec, kind, **k):
    return {"decisionId": str(uuid.uuid4()), "recommendationId": rec["recommendationId"], "decision": kind, "shownAction": rec["action"], "decidedAt": "2026-02-14T18:30:00+05:30", **k}


def test_app_gets_the_same_list_as_superset(go, app, ch):
    out, sent = go(HARD)
    assert out["kafka_messages"] == 1 and sent[0][0] == f"camp-1|{DAY}|{FAC}"
    got = app.list().json()
    assert got["facilityName"] == "Old Town" and got["summary"].startswith("200 of 400 children") and got["facts"]["coverage"] == 50
    table = ch.ch.query(f"SELECT `Severity`, `Issue`, `Action for tomorrow` FROM {ch.db}.action_list ORDER BY rank")
    assert [(r["severity"], r["issue"], r["action"]) for r in got["recommendations"]] == [tuple(r.values()) for r in table] and len(table) == 2


def test_tenant_and_areas_above_the_facility_are_saved(go, app, ch, pg):
    go(HARD)
    q = "SELECT DISTINCT tenant_id, level_two_code, level_three_code, level_four_code, level_five_code FROM "
    want = ("kb", "IN_X", "IN_X_1", "IN_X_1_1", FAC)
    assert [tuple(r.values()) for x in (ch.ch.query(q + ch.db + ".action_list"), ch.ch.query(q + ch.db + ".facility_list"), pg.execute(q + "nba.recommendation").fetchall()) for r in x] == [want] * 3


def test_solved_problem_disappears_and_empty_list_is_sent(go, app):
    go(HARD)
    go(data())
    assert app.list().json()["recommendations"] == [] and "No important problem" in app.list().json()["summary"]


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


def test_feedback_reaches_the_next_day(go, app, ch):
    go(SLOW, "2026-02-13")
    rec = next(r for r in app.list("2026-02-13").json()["recommendations"] if r["ruleId"] == "COVERAGE_BELOW_PLAN")
    app.post("/nba/v1/decisions", json=[decision(rec, "REJECTED", reasonCode="UNSUITABLE_ACTION", reason="The river is high", finalAction="Two teams walked together")], headers=ME)
    out, _ = go(SLOW, DAY)
    assert out["feedback_rows"] == 1
    sheet = json.loads(ch.ch.query(f"SELECT sheet FROM {ch.db}.facility_day WHERE day = '{DAY}'")[0]["sheet"])
    ex = sheet["past_feedback"]["COVERAGE_BELOW_PLAN"]["examples"][0]
    assert (ex["reason"], ex["supervisor_did"], ex["decision"]) == ("The river is high", "Two teams walked together", "rejected")
    now = next(r for r in app.list().json()["recommendations"] if r["ruleId"] == "COVERAGE_BELOW_PLAN")
    assert rec["penalty"] == 2 and now["penalty"] == 3.33 and now["daysInARow"] == 2 and now["priority"] == 100
    parts = json.loads(ch.ch.query(f"SELECT score_parts AS s FROM {ch.db}.action_list WHERE day = '{DAY}' AND rule_id = 'COVERAGE_BELOW_PLAN'")[0]["s"])
    assert parts["plans"][0]["suitability"] == 0.67 and parts["plans"][0]["leftOut"] == "supervisors find it unsuitable"
    assert go(SLOW, "2026-02-13")[0]["feedback_rows"] == 0                  # a replay of the earlier day does not see later decisions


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
    assert go(HARD, DAY, {**RULES, "campaignNumber": "camp-2"})[0]["feedback_rows"] == 1
    assert go(HARD, DAY, {**RULES, "campaignNumber": "camp-3", "campaignType": "OTHER"})[0]["feedback_rows"] == 0


def test_decided_recommendation_keeps_its_text(go, app, pg):
    go(HARD)
    rec = app.list().json()["recommendations"][0]
    app.post("/nba/v1/decisions", json=[decision(rec, "ACCEPTED")], headers=ME)
    m = {"tenantId": "kb", "levels": {}, "campaignNumber": "camp-1", "day": DAY, "facility": FAC, "facilityName": "x", "summary": "x", "facts": {}, "runId": str(uuid.uuid4()), "recommendations": [{**rec, "action": "new text", "campaignDay": 3}]}
    app_api.save_message(pg, m)
    assert pg.execute("SELECT action FROM nba.recommendation WHERE recommendation_id = %s", (rec["recommendationId"],)).fetchone()["action"] == rec["action"]


def test_no_data_is_a_failed_run_and_feedback_trouble_is_not(ch, monkeypatch):
    monkeypatch.setattr(facts, "load", lambda *a: data(area_day=[]))
    with pytest.raises(RuntimeError):
        run.run_day(None, ch, RULES, "file", DAY)
    assert [r["status"] for r in ch.ch.query(f"SELECT status FROM {ch.db}.run")] == ["failed"]
    monkeypatch.setattr(facts, "load", lambda *a: copy.deepcopy(HARD))
    assert run.run_day(None, ch, RULES, "file", DAY, pg_url="host=127.0.0.1 port=1 dbname=x connect_timeout=1")["actions"] == 2


@pytest.mark.skipif(not os.environ.get("KAFKA_BOOTSTRAP"), reason="needs a Kafka")
def test_through_a_real_kafka(ch, pg, monkeypatch):
    topic = "t-nba-" + uuid.uuid4().hex[:8]
    monkeypatch.setattr(publish, "TOPIC", topic); monkeypatch.setattr(app_api, "TOPIC", topic); monkeypatch.setenv("NBA_GROUP", topic)
    monkeypatch.setattr(facts, "load", lambda *a: copy.deepcopy(HARD))
    run.run_day(None, ch, RULES, "file", DAY, send=publish.sender())
    stop, state = threading.Event(), {"read": 0, "error": ""}
    t = threading.Thread(target=app_api.consume, args=(stop, state)); t.start()
    for _ in range(60):
        if state["read"]:
            break
        time.sleep(0.5)
    stop.set(); t.join(15)
    from confluent_kafka.admin import AdminClient
    admin = AdminClient({"bootstrap.servers": os.environ["KAFKA_BOOTSTRAP"]})
    admin.delete_topics([topic])[topic].result(15)
    assert state == {"read": 1, "error": ""} and pg.execute("SELECT count(*) AS n FROM nba.recommendation").fetchone()["n"] == 2


def test_live_run_knows_that_the_day_is_not_complete(ch, monkeypatch):
    from datetime import datetime, timedelta
    from zoneinfo import ZoneInfo
    seen, today = [], datetime.now(ZoneInfo("Asia/Kolkata")).date()
    monkeypatch.setattr(facts, "load", lambda s, r, day, as_of: seen.append((day, as_of)) or copy.deepcopy(HARD))
    for d in (today, today - timedelta(days=1), today - timedelta(days=2)):
        run.run_day(None, ch, {**RULES, "startDate": str(today - timedelta(days=3))}, "file", str(d))
    assert [bool(a) for _, a in seen] == [True, True, False]
