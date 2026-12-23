"""The list is saved first and the AI's texts come after it: a slow or broken AI never costs the list, and the run says what is missing. Made-up data."""
import copy
from types import SimpleNamespace as NS

import pytest
from conftest import DAY, FAC, RULES
from test_ai import ANSWER, BURST, Client
from test_flow import app, decision, send  # noqa: F401

from engine import ai, facts, run


@pytest.fixture
def night(results, monkeypatch):
    def f(client, **k):
        monkeypatch.setattr(facts, "load", lambda *a: copy.deepcopy(BURST))
        return run.run_day(None, results, RULES, "file", DAY, None, "claude-opus-5-6", (FAC,), [5], lambda: client, **k)
    return f


def last_run(results):
    return tuple(results.pg.execute("SELECT status, actions, ai_actions, error FROM nba.run ORDER BY finished_at DESC LIMIT 1").fetchone().values())


class During(Client):
    """Does something while the AI is still writing."""
    def __init__(self, act):
        super().__init__(ANSWER)
        self.act = act

    def create(self, **k):
        self.act()
        return super().create(**k)


def test_the_list_can_be_read_while_the_ai_is_still_writing(night, app, results):  # noqa: F811
    seen = []
    night(During(lambda: seen.append(([c["action"] for c in app.cards()], last_run(results)))))
    cards, state = seen[0]
    assert cards[0].startswith("Visit a few of the households") and state == ("success", 1, 0, "")
    assert [c["action"] for c in app.cards()] == ["Check Team aaaaaaaa.", "Go to Old Town."] and last_run(results) == ("success", 2, 2, "")


def test_an_answer_given_while_the_ai_writes_keeps_its_text(night, app):  # noqa: F811
    night(During(lambda: send(app, decision(app.cards()[0], "ACCEPTED"))))
    card = next(c for c in app.cards() if c["ruleId"] == "MANY_ENTRIES_PER_MINUTE")
    assert card["action"].startswith("Visit a few of the households") and card["rules"][0]["decision"] == "ACCEPTED"


def test_a_newer_list_is_not_touched_by_an_older_run(night, results):
    got = night(During(lambda: results.pg.execute("UPDATE nba.facility_day SET run_id = gen_random_uuid()")))
    assert list(got["ai_missing"]) == ["RuntimeError: a newer run has replaced this list"]
    assert results.pg.execute("SELECT DISTINCT action_by FROM nba.recommendation").fetchall() == [{"action_by": "rule"}]


def test_a_saved_answer_is_on_the_list_from_the_start(night, results, monkeypatch):
    night(Client(ANSWER))
    monkeypatch.setattr(results, "save_ai", None)               # not needed any more
    assert night(Client(ANSWER))["ai_actions"] == 2 and last_run(results) == ("success", 2, 2, "")


@pytest.mark.parametrize("client, why", [(Client({**ANSWER, "summary": "No visits are needed."}), "nothing has to be done"), (Client(ANSWER, stop="refusal"), "stop_reason refusal"),
                                        (NS(beta=NS(messages=NS(create=lambda **k: (_ for _ in ()).throw(TimeoutError())))), "no answer: TimeoutError")])
def test_a_missing_ai_text_is_written_in_the_run(night, results, client, why):
    night(client)
    status, actions, by_ai, error = last_run(results)
    assert (status, actions, by_ai) == ("success", 1, 0) and error.startswith("AI text missing for 1 of 1 facilities: ") and why in error


def test_an_answer_that_was_cut_off_is_asked_again_and_a_refusal_is_not(night):
    for stop, calls in (("max_tokens", 2), ("refusal", 1)):
        c = Client({**ANSWER, "summary": stop}, stop=stop)
        night(c); night(c)
        assert len(c.sent) == calls


def test_a_saved_answer_is_checked_again(night, results, monkeypatch):
    night(Client(ANSWER))
    monkeypatch.setattr(ai, "problems", lambda *a: ["a new check"])
    assert night(Client(ANSWER))["ai_missing"] == {"a new check": 1} and last_run(results)[2] == 0


def test_the_card_names_the_model_that_really_wrote_it(night, results):
    c = Client(ANSWER)
    real = c.create
    c.beta = NS(messages=NS(create=lambda **k: NS(**vars(real(**k)), model="claude-opus-4-8")))
    night(c)
    assert {r["ai_model"] for r in results.pg.execute("SELECT ai_model FROM nba.recommendation").fetchall()} == {"claude-opus-4-8"}


def test_the_most_urgent_facilities_come_first():
    row = lambda severity, days, priority: {"severity": severity, "days_in_a_row": days, "priority": priority}
    by = {"calm": [row("low", 9, 99)], "new": [row("critical", 1, 100)], "old": [row("medium", 3, 40), row("critical", 3, 100)], "high": [row("high", 5, 90)], "named": [row("medium", 1, 30)], "none": []}
    assert run.most_urgent(by, {"named", "calm"}, 2) == ["old", "new", "named"] and run.most_urgent(by, set(), 0) == []


def test_two_calls_in_a_row_without_an_answer_stop_the_rest():
    asked, answers = [], ["no answer: TimeoutError", "", "no answer: TimeoutError", "no answer: TimeoutError", "", ""]
    missing = run.ai_texts(list("abcdef"), lambda code: asked.append(code) or answers["abcdef".index(code)], lambda code: None)
    assert asked == list("abcd") and missing == {"no answer: TimeoutError": 3, "not asked, the AI does not answer": 2}
