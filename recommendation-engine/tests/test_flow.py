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


def test_solved_problem_disappears_and_empty_list_is_sent(go, app):
    go(HARD)
    go(data())
    assert app.list().json()["recommendations"] == [] and "No important problem" in app.list().json()["summary"]


def test_decisions_are_saved_once_and_bad_ones_are_refused(go, app, pg):
    go(HARD)
    a, b = app.list().json()["recommendations"]
    items = [decision(a, "ACCEPTED"), decision(b, "CHANGED", finalAction="Phone first", reason="Too far"), decision(b, "REJECTED"), decision({**a, "recommendationId": str(uuid.uuid4())}, "ACCEPTED")]
    say = lambda r: [x["status"] for x in r.json()]
    assert say(app.post("/nba/v1/decisions", json=items, headers=ME)) == ["saved", "saved", "error", "error"]
    assert say(app.post("/nba/v1/decisions", json=items[:2], headers=ME)) == ["already saved", "already saved"]
    assert app.post("/nba/v1/decisions", json=items).status_code == 401
    rows = pg.execute("SELECT decision, final_action, reason, decided_by FROM nba.penalty_input ORDER BY decision").fetchall()
    assert [tuple(r.values()) for r in rows] == [("ACCEPTED", a["action"], None, "supervisor-1"), ("CHANGED", "Phone first", "Too far", "supervisor-1")]


def test_feedback_reaches_the_next_day(go, app, ch):
    go(SLOW, "2026-02-13")
    rec = next(r for r in app.list("2026-02-13").json()["recommendations"] if r["ruleId"] == "COVERAGE_BELOW_PLAN")
    app.post("/nba/v1/decisions", json=[decision(rec, "REJECTED", reason="No vehicle", finalAction="Two teams walked together")], headers=ME)
    out, _ = go(SLOW, DAY)
    assert out["feedback_rows"] == 1
    sheet = json.loads(ch.ch.query(f"SELECT sheet FROM {ch.db}.facility_day WHERE day = '{DAY}'")[0]["sheet"])
    ex = sheet["past_feedback"]["COVERAGE_BELOW_PLAN"]["examples"][0]
    assert (ex["reason"], ex["supervisor_did"], ex["decision"]) == ("No vehicle", "Two teams walked together", "rejected")
    now = next(r for r in app.list().json()["recommendations"] if r["ruleId"] == "COVERAGE_BELOW_PLAN")
    assert now["penalty"] > 0 and now["daysInARow"] == 2
    assert go(SLOW, "2026-02-13")[0]["feedback_rows"] == 0                  # a replay of the earlier day does not see later decisions


def test_other_campaign_of_the_same_type_learns_too(go, app):
    go(HARD, "2026-02-13")
    rec = app.list("2026-02-13").json()["recommendations"][0]
    app.post("/nba/v1/decisions", json=[decision(rec, "REJECTED", reason="Not true")], headers=ME)
    assert go(HARD, DAY, {**RULES, "campaignNumber": "camp-2"})[0]["feedback_rows"] == 1
    assert go(HARD, DAY, {**RULES, "campaignNumber": "camp-3", "campaignType": "OTHER"})[0]["feedback_rows"] == 0


def test_decided_recommendation_keeps_its_text(go, app, pg):
    go(HARD)
    rec = app.list().json()["recommendations"][0]
    app.post("/nba/v1/decisions", json=[decision(rec, "ACCEPTED")], headers=ME)
    m = {"campaignNumber": "camp-1", "day": DAY, "facility": FAC, "facilityName": "x", "summary": "x", "facts": {}, "runId": str(uuid.uuid4()), "recommendations": [{**rec, "action": "new text", "campaignDay": 3}]}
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
