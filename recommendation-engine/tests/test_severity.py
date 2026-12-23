"""How severe a problem is: importance x size x days in a row."""
import copy

import pytest
from conftest import DAY, FAC, RULES, data

from engine import evaluate, score

SET = RULES["penalty"]


def with_rule(rule, **k):
    r = copy.deepcopy(RULES)
    next(x for x in r["rules"] if x["ruleId"] == rule).update(k)
    return r


def first(d, rules):
    sig, F = evaluate.signals(d, rules, DAY)
    return evaluate.actions(sig, F, rules, {})[0]


@pytest.mark.parametrize("importance, size, days, want", [
    ("medium", 1, 1, (30, "medium")), ("medium", 1.5, 2, (49.5, "medium")), ("medium", 2, 1, (60, "high")), ("medium", 9, 9, (78, "high")),
    ("high", 1, 1, (60, "high")), ("high", 1.7, 1, (100, "critical")), ("low", 2, 4, (26, "low")), ("medium", .5, 1, (15, "low")), ("critical", 1, 1, (100, "critical"))])
def test_severity_is_importance_times_size_times_days(importance, size, days, want):
    p = score.priority(importance, size, days, SET)
    assert (p, score.severity(p, SET)) == want


def test_a_bigger_problem_is_more_severe_with_the_same_rule():
    rule = with_rule("MISSED_CHILDREN", severity="medium", levels=[], params={"min_rate": .1, "min_count": 30})
    found = lambda n: first(data(given=390, missed=[{"project_id": "p", "area": FAC + "_1", "missed": n, "registered": 100}]), rule)
    assert [(found(n)["severity"], found(n)["importance"]) for n in (30, 60)] == [("medium", "medium"), ("high", "medium")]


def test_a_level_of_the_rule_is_the_least_severity_and_does_not_count_the_size_twice():
    rule = with_rule("MISSED_CHILDREN", severity="medium", levels=[{"severity": "high", "when": {"missed_min": 60}}], params={"min_rate": .1, "min_count": 60})
    r = first(data(given=390, missed=[{"project_id": "p", "area": FAC + "_1", "missed": 60, "registered": 600}]), rule)
    assert (r["importance"], r["at_least"], r["priority"], r["severity"]) == ("medium", "high", 60, "high")
