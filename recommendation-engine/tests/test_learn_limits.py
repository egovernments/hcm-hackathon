"""What the learning AI must leave alone: the campaign manager's own words, safety alerts, and a rule that already went back and forth. Made-up data."""
import copy

import pytest
from test_learn import AI, BASE, NEW, OLD, RID, TEXT, world  # noqa: F401

from engine import learn

MINE = "The manager's own plan for these households."
did = lambda *steps, field="severity": [{"rule_id": RID, "field": field, "old_value": a, "new_value": b} for a, b in zip(steps, steps[1:], strict=False)]
now = lambda **k: {**copy.deepcopy(OLD), **k}


def test_what_the_manager_wrote_first_is_not_changed_and_not_even_asked(world):  # noqa: F811
    own = world.own()
    next(r for r in own["rules"] if r["ruleId"] == RID)["planOfAction"] = MINE
    world.mdms.save(own)
    world.answers(rule=now(planOfAction=MINE))
    ai = AI(TEXT)
    out = world.go(ai)
    assert out["changed"] == [] and "manager" in out["refused"][0]["refused"] and world.rule()["planOfAction"] == MINE
    assert "planOfAction" not in ai.asked[0]["rules"][0]["may_change"] and "severity" in ai.asked[0]["rules"][0]["may_change"]      # the other fields stay open


def test_nothing_may_be_changed_so_no_call_is_paid(world, monkeypatch):  # noqa: F811
    world.answers()
    monkeypatch.setattr(learn, "may_change", lambda *a: {})
    ai = AI(TEXT)
    assert world.go(ai)["changed"] == [] and ai.asked == []


def test_an_mdms_that_may_not_be_written_stops_before_the_paid_call(world):  # noqa: F811
    def read_only():
        raise PermissionError("read only")
    world.answers()
    world.mdms.may_write, ai = read_only, AI(TEXT)
    with pytest.raises(PermissionError):
        world.go(ai)
    assert ai.asked == [] and world.go(ai, dry_run=True)["changed"]          # to look is always possible


@pytest.mark.parametrize("severity, default, changes, may", [
    ("medium", "medium", [], ["high", "low"]), ("high", "medium", [], None), ("high", "medium", did("medium", "high"), ["medium"]), ("low", "medium", did("medium", "high"), None)])
def test_a_severity_of_the_manager_stays(severity, default, changes, may):
    assert learn.may_change(now(severity=severity), now(severity=default), changes).get("severity") == may


def test_a_child_with_two_doses_never_becomes_less_important():
    rule = next(r for r in BASE["rules"] if r["ruleId"] == "REPEAT_DELIVERIES")
    at = lambda s: learn.may_change({**rule, "severity": s}, {**rule, "severity": s}).get("severity")
    assert at("medium") == ["high"] and at("high") is None and at("critical") is None


def test_one_step_back_is_fine_but_not_back_and_forth():
    look = lambda new, *steps: learn.refused(now(severity=steps[-1]), {"severity": ["high", "medium", "low"]}, "severity", new, did(*steps))
    assert look("medium", "medium", "low") == ("medium", "")
    assert "for the campaign manager" in look("low", "medium", "low", "medium")[1] and look("high", "medium", "low", "medium") == ("high", "")


@pytest.mark.parametrize("new, why", [("No action is needed, the lists are correct.", "nothing has to be done"), ("Ask the team why it made false entries.", "blames"), ("Read www.example.org before the visit.", "link")])
def test_a_plan_that_says_the_opposite_or_blames_is_refused(new, why):
    assert why in learn.refused(OLD, learn.may_change(OLD, OLD), "planOfAction", new, [])[1]
    assert learn.refused(OLD, learn.may_change(OLD, OLD), "planOfAction", NEW.replace("17:00", "sunset"), [])[1] == ""
