import copy
import json
from types import SimpleNamespace as NS

import pytest
from conftest import DAY, FAC, RULES, data, worker

from engine import ai, facts, run

SHEET = {"facility": "IN_1_1_1_1", "coverage_percent": 61.4, "given_total": 1250, "extra_team_days_needed": 7, "issues": [
    {"rank": 1, "severity": "high", "issue": "44 children left", "areas": ["IN_1_1_1_1"], "teams": ["Team A"]}, {"rank": 2, "severity": "low", "issue": "y", "areas": [], "teams": []}],
    "past_feedback": {"X": {"examples": [{"supervisor_did": "Visit 777 huts"}]}}}
GOOD = {"summary": "Coverage is 61%.", "actions": [{"rank": 1, "action": "Team A goes to IN_1_1_1_1.", "reason": "1,250 reached."}], "suggestions": []}


def test_good_answer_passes():
    assert ai.problems(GOOD, SHEET, 2) == []
    assert ai.problems({**GOOD, "summary": "44 children are left, about 7 team-days."}, SHEET, 2) == []


def test_priority_is_not_for_the_supervisor():
    sheet = {**SHEET, "issues": [{**SHEET["issues"][0], "priority": 88.0, "suitability": 0.67}, SHEET["issues"][1]]}
    assert ai.problems(GOOD, sheet, 2) == [] and ai.problems({**GOOD, "summary": "Priority 88."}, sheet, 2)


@pytest.mark.parametrize("change", [
    {"summary": "Visit 40 houses."}, {"summary": "Go to IN_9_9_9_9."}, {"summary": "Ask Team B."}, {"summary": "44 households are left."}, {"summary": "Visit 777 huts."}, {"summary": " "},
    {"actions": []}, {"actions": GOOD["actions"] * 2}, {"actions": [{"rank": 1, "action": " ", "reason": ""}]},
    {"suggestions": [{"issue": "a", "action": "b", "reason": "c", "severity": "low", "areas": []}] * 3}])
def test_bad_answer_is_caught(change):
    assert ai.problems({**GOOD, **change}, SHEET, 2)


class Client:
    def __init__(self, *answers, stop="end_turn"):
        self.sent, self.answers, self.stop, self.beta = [], list(answers), stop, NS(messages=self)

    def create(self, **k):
        self.sent.append(k)
        a = self.answers.pop(0) if len(self.answers) > 1 else self.answers[0]
        return NS(stop_reason=self.stop, usage=NS(input_tokens=1000, output_tokens=100), content=[NS(type="text", text=json.dumps(a))])


BURST = data(worker_day=[worker(burst_minutes=5, max_in_minute=6, burst_records=25)])
ANSWER = {"summary": "Check Team A first.", "actions": [{"rank": 1, "action": "Check Team A.", "reason": "5 busy minutes."}],
          "suggestions": [{"issue": "Extra", "action": "Go to " + FAC + ".", "reason": "Because.", "severity": "medium", "areas": []}]}


def go(results, monkeypatch, client, calls=5, facilities=(FAC,)):
    monkeypatch.setattr(facts, "load", lambda *a: copy.deepcopy(BURST))
    run.run_day(None, results, RULES, "file", DAY, None, "claude-opus-5-6", facilities, [calls], lambda: client)
    return [tuple(r.values()) for r in results.pg.execute('SELECT "Team", "Action for tomorrow", source, action_by FROM nba.action_list ORDER BY rank').fetchall()]


def test_ai_action_is_saved_with_names_and_reused(results, monkeypatch):
    c = Client(ANSWER)
    for _ in range(2):
        assert go(results, monkeypatch, c) == [("Team aaaaaaaa", "Check Team aaaaaaaa.", "rule", "ai"), ("", "Go to Old Town.", "ai_suggestion", "ai")]
    assert len(c.sent) == 1 and "aaaaaaaa" not in json.dumps(c.sent)
    assert results.pg.execute("SELECT summary, summary_by FROM nba.facility_list").fetchall() == [{"summary": "Check Team aaaaaaaa first.", "summary_by": "ai"}]


def test_wrong_fact_gets_one_more_try(results, monkeypatch):
    wrong = {**ANSWER, "summary": "777 houses"}
    c = Client(wrong, ANSWER)
    assert go(results, monkeypatch, c)[0][3] == "ai" and len(c.sent) == 2 and "777" in c.sent[1]["messages"][0]["content"]
    c = Client(wrong)
    results.pg.execute("TRUNCATE nba.ai_answer")
    for _ in range(2):
        assert go(results, monkeypatch, c)[0][3] == "rule"
    assert len(c.sent) == 2


@pytest.mark.parametrize("client,calls,facilities", [(Client(ANSWER, stop="refusal"), 1, (FAC,)), (Client(ANSWER), 0, (FAC,)), (Client(ANSWER), 1, ("OTHER",))])
def test_plan_from_the_rules_stays_when_ai_fails_or_is_not_asked(results, monkeypatch, client, calls, facilities):
    r = go(results, monkeypatch, client, calls, facilities)
    assert len(r) == 1 and r[0][1].startswith("Visit a few of the households") and r[0][3] == "rule"


def test_busy_clickhouse_is_tried_again(monkeypatch):
    import io
    import urllib.error
    answers = [urllib.error.HTTPError("u", 500, "x", {}, io.BytesIO(b"TOO_MANY_SIMULTANEOUS_QUERIES")), io.BytesIO(b'{"n": 1}\n')]

    def fake(*a, **k):
        x = answers.pop(0)
        if isinstance(x, Exception):
            raise x
        return x
    monkeypatch.setattr("urllib.request.urlopen", fake); monkeypatch.setattr("time.sleep", lambda s: None)
    env = {f"CH_{k}": "x" for k in ("HOST", "PORT", "DATABASE", "USER", "PASSWORD")}
    assert facts.ClickHouse(env).query("SELECT 1") == [{"n": 1}] and answers == []


def test_no_answer_from_the_ai_keeps_the_standard_action_and_is_asked_again():
    class Down:
        beta = NS(messages=NS(create=lambda **k: (_ for _ in ()).throw(TimeoutError())))
    saved = []
    results = NS(saved_answer=lambda *a: None, save_answer=lambda *a: saved.append(a))
    sheet = {"issues": [{"rank": 1, "severity": "high"}]}
    res = ai.answer(results, Down, "claude-opus-5-6", sheet, "h", 2, [1])
    assert res["problems"] == ["no answer: TimeoutError"] and saved == [] and ai.apply([{"rank": 1}], "m", res, {}) == ""
