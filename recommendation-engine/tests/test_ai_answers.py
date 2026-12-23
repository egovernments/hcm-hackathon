"""Answers to a text that the AI wrote: asked again for every card, for the AI only, and never against the rule's own action. Made-up data only."""
import copy
import json

import pytest
from conftest import DAY, FAC, RULES
from test_ai import ANSWER, BURST, Client
from test_flow import app, decision, send  # noqa: F401

from engine import facts, feedback, learn, run

RULE, BEFORE, AFTER = "MANY_ENTRIES_PER_MINUTE", "2026-02-13", "2026-02-15"


@pytest.fixture
def night(results, monkeypatch, app):  # noqa: F811
    """Makes the list of a day, with or without the AI, and gives the rule's part of the card, as the app sees it."""
    def f(day, ai=True):
        monkeypatch.setattr(facts, "load", lambda *a: {**copy.deepcopy(BURST), "facility_day": [{**BURST["facility_day"][0], "day": day}]})
        run.run_day(None, results, RULES, "file", day, None, "claude-opus-5-6" if ai else None, (FAC,), [5], lambda: Client(ANSWER))
        return next(r for c in app.list().json()["insights"] for r in c["rules"] if r["ruleId"] == RULE)
    return f


def test_each_ai_text_is_answered_on_its_own_card(night, app):  # noqa: F811
    first = night(BEFORE)
    assert first["action"] == "Check Team aaaaaaaa." and send(app, decision(first, "REJECTED", reasonCode="UNSUITABLE_ACTION")) == ["saved"]
    second = night(DAY)
    assert second["ruleVersion"] == first["ruleVersion"] and second["decision"] is None       # the buttons are back
    assert send(app, decision(second, "ACCEPTED"), decision(second, "REJECTED", reason="No")) == ["saved", "409 ALREADY_DECIDED"]      # on one card the answer is still final
    assert night(DAY)["decision"] == "ACCEPTED"


def test_the_rules_own_text_is_still_answered_once(night, app):  # noqa: F811
    assert send(app, decision(night(BEFORE, ai=False), "ACCEPTED")) == ["saved"]
    assert night(DAY, ai=False)["decision"] == "ACCEPTED"
    assert night(DAY)["decision"] is None                   # now the AI wrote the action


@pytest.mark.parametrize("ai, suitability", [(True, 0.8), (False, 0.67)])
def test_only_answers_to_the_rules_own_text_count_against_its_action(night, app, pg, ai, suitability):  # noqa: F811
    card = night(BEFORE, ai=ai)
    assert send(app, decision(card, "REJECTED", reasonCode="UNSUITABLE_ACTION", reason="The team was ill")) == ["saved"]
    plan = pg.execute("SELECT plan_id FROM nba.recommendation WHERE recommendation_id = %s", (card["insightId"],)).fetchone()["plan_id"]
    past = feedback.load(pg, "AZT", DAY, RULES["penalty"])
    assert round(past.suitability(RULE, FAC, plan), 2) == suitability and (past.last(RULE, FAC, plan) is None) == ai
    assert "The team was ill" in json.dumps(past.for_ai(RULE, FAC))      # the AI reads both


def test_answers_to_an_ai_text_do_not_change_the_rule(night, app, pg, monkeypatch):  # noqa: F811
    monkeypatch.setattr(learn, "MIN_ANSWERS", 1); monkeypatch.setattr(learn, "MIN_FACILITIES", 1)
    seen = lambda: learn.evidence(learn.answers(pg, "camp-1", AFTER), RULES)
    send(app, decision(night(BEFORE), "REJECTED", reasonCode="UNSUITABLE_ACTION"))
    assert RULE not in seen()
    send(app, decision(night(DAY, ai=False), "REJECTED", reasonCode="UNSUITABLE_ACTION"))
    assert seen()[RULE]["answers"] == 1


def test_the_ai_is_told_which_text_was_its_own(night, app, results):  # noqa: F811
    for day, ai_wrote in ((BEFORE, True), (DAY, False)):
        card = night(day, ai_wrote)
        send(app, decision(card, "REJECTED", reasonCode="UNSUITABLE_ACTION"))
    told = feedback.load(results.pg, RULES["campaignType"], AFTER, RULES["penalty"]).for_ai(RULE, FAC)["examples"]
    assert [(x["day"], x.get("your_own_text", False)) for x in told] == [(DAY, False), (BEFORE, True)]
