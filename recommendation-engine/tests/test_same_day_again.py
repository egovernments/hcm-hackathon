"""The list of one day is made again: the same rules add nothing, a changed limit gives new rows with the new version. Made-up data."""
import copy

from conftest import RULES, area, data
from test_flow import DAY, HARD, go  # noqa: F401


def with_refusal_limit(limit, version):
    rules = copy.deepcopy(RULES)
    next(r for r in rules["rules"] if r["ruleId"] == "REFUSALS_TODAY").update(params={"min_rate": 0.1, "min_count": limit}, version=version)
    return {**rules, "version": version}


def rows(pg, only="true"):
    return pg.execute(f"SELECT recommendation_id, rule_id, rule_version, detail, is_current FROM nba.recommendation WHERE day = %s AND {only} ORDER BY rule_version, recommendation_id", (DAY,)).fetchall()


def test_the_same_day_again_adds_no_rows(go, pg):  # noqa: F811
    go(HARD)
    first = rows(pg)
    go(HARD)
    assert len(first) == 2 and rows(pg) == first


def test_a_changed_refusal_limit_gives_new_rows_and_the_first_ones_stay(go, pg):  # noqa: F811
    refused = data(given=390, area_day=[area(refused=12), area(2, refused=9)])
    go(refused, rules=with_refusal_limit(10, 1))
    first = rows(pg, "rule_id = 'REFUSALS_TODAY'")
    assert [(r["rule_version"], r["is_current"]) for r in first] == [(1, True)]          # 12 is over the limit of 10, 9 is not
    go(refused, rules=with_refusal_limit(8, 2))
    now = rows(pg, "rule_id = 'REFUSALS_TODAY'")
    assert [(r["rule_version"], r["is_current"]) for r in now] == [(1, False), (2, True), (2, True)]
    assert {**now[0], "is_current": True} == first[0]
