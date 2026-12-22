import pytest

from app.eligibility import ConditionError, evaluate, first_match


@pytest.mark.parametrize("condition,facts,expected", [
    ("3<=age<11", {"age": 3}, True),
    ("3<=age<11", {"age": 11}, False),          # the upper bound is excluded, as stored in HCM
    ("12<=age<59", {"age": 58}, True),
    ("0<=age<59", {"age": 0}, True),
    ("1<=ageandage<=2", {"age": 2}, True),
    ("1<=ageandage<=2", {"age": 3}, False),
    ("0<=ageandage<=59", {"age": 59}, True),
    ("memberCount>=1andmaxCount<=3", {"memberCount": 3}, True),
    ("memberCount>=1andmaxCount<=3", {"memberCount": 4}, False),
    ("memberCount >= 4 and maxCount <= 6", {"memberCount": 5}, True),
    ("3<=age<11", {"age": None}, False),        # unknown age is never eligible
    ("3<=age<11", {}, False),
    ("", {}, True),
])
def test_evaluate(condition, facts, expected):
    assert evaluate(condition, facts) is expected


def test_bad_condition_is_reported():
    with pytest.raises(ConditionError):
        evaluate("age<<3", {"age": 1})
    with pytest.raises(ConditionError):
        evaluate("age<", {"age": 1})


def test_first_match_picks_the_rule_for_the_age():
    rules = [{"condition": "3<=age<11", "product": "SPAQ 1"}, {"condition": "12<=age<59", "product": "SPAQ 2"}]
    rule, amount = first_match(rules, {"age": 30})
    assert rule["product"] == "SPAQ 2" and amount == 1
    assert first_match(rules, {"age": 11}) is None


@pytest.mark.parametrize("members,nets", [(1, 1), (2, 1), (3, 2), (7, 4), (15, 4)])
def test_bed_net_quantity_formula_from_bihar(members, nets):
    rules = [{"condition": "MIN(CEIL(memberCount/2), 4)", "product": "ITN", "quantity": 1}]
    assert first_match(rules, {"memberCount": members})[1] == nets


def test_formula_allows_only_arithmetic():
    from app.eligibility import quantity
    with pytest.raises(ConditionError):
        quantity("__import__('os').system('true')", {})
    with pytest.raises(ConditionError):
        quantity("memberCount.real", {"memberCount": 2})
