"""What Superset shows: the limit of each rule, and which problems are new, repeated or solved. Made-up data only."""
import copy
import json

import pytest
from conftest import DAY, FAC, RULES, area, data, worker
from test_flow import HARD, SLOW, app, go  # noqa: F401

BEFORE, AFTER = "2026-02-13", "2026-02-15"
LATE = {"visits": 100, "first_given": "13:30"}


def shown(pg, day=DAY):
    """rule -> status in the list of this day."""
    rows = pg.execute("SELECT rule_id, status FROM nba.action_list WHERE day = %s", (day,)).fetchall()
    assert len({r["rule_id"] for r in rows}) == len(rows)
    return {r["rule_id"]: r["status"] for r in rows}


def checks(pg, day, **rules):
    pg.execute("UPDATE nba.facility_day SET checked = checked || %s WHERE day = %s", (json.dumps(rules), day))


def test_the_limit_is_the_same_in_the_table_superset_and_the_app(go, app, pg):  # noqa: F811
    go(HARD)
    want = {"COVERAGE_BELOW_PLAN": "below 80% of the plan", "MANY_ENTRIES_PER_MINUTE": "from 5 minutes with 4 entries or more"}
    assert {r["rule_id"]: r["Limit"] for r in pg.execute('SELECT rule_id, "Limit" FROM nba.action_list').fetchall()} == want
    assert {r["rule_id"]: r["rule_limit"] for r in pg.execute("SELECT rule_id, rule_limit FROM nba.recommendation").fetchall()} == want
    assert {c["ruleId"]: c["evidence"].split("(limit: ")[1] for c in app.cards()} == {k: v + ")" for k, v in want.items()}


def test_new_repeated_and_solved(go, app, pg):  # noqa: F811
    go(SLOW, BEFORE)
    go({**SLOW, "area_day": [area(refused=20)]}, DAY)
    assert shown(pg, BEFORE) == {"COVERAGE_BELOW_PLAN": "new"} and shown(pg) == {"COVERAGE_BELOW_PLAN": "repeated", "REFUSALS_TODAY": "new"}
    go(SLOW, AFTER)
    assert shown(pg, AFTER) == {"COVERAGE_BELOW_PLAN": "repeated", "REFUSALS_TODAY": "solved"}
    r = pg.execute("SELECT * FROM nba.action_list WHERE status = 'solved'").fetchone()
    assert (str(r["day"]), r["campaign_day"], r["rank"], r["severity_rank"], r["Severity"], r["Locality"]) == (AFTER, 4, None, 5, "medium", FAC + "_1") and r["also_flagged_yesterday"]
    assert r["Detail"].startswith("Flagged on day 3.") and r["Action for tomorrow"] == "Solved, nothing to do"
    assert [c["ruleId"] for c in app.cards()] == ["COVERAGE_BELOW_PLAN"]                    # the app gets only what is still open


def test_solved_is_shown_on_one_day_and_goes_away_when_the_problem_is_back(go, pg):  # noqa: F811
    go(SLOW, BEFORE)
    go(data(), DAY)
    go(data(given=400), AFTER)
    assert (shown(pg), shown(pg, AFTER)) == ({"COVERAGE_BELOW_PLAN": "solved"}, {})
    go(SLOW, DAY)                                       # a later run of the same day finds it again
    assert (shown(pg), shown(pg, AFTER)) == ({"COVERAGE_BELOW_PLAN": "repeated"}, {"COVERAGE_BELOW_PLAN": "solved"})


def test_not_checked_is_not_solved(go, pg):  # noqa: F811
    go(SLOW, BEFORE)
    go(data(), DAY)
    pg.execute("UPDATE nba.facility_day SET checked = checked - 'COVERAGE_BELOW_PLAN' WHERE day = %s", (DAY,))        # switched off, or teams have not synced
    assert shown(pg) == {}
    go(data(given=400), AFTER)
    assert shown(pg, AFTER) == {"COVERAGE_BELOW_PLAN": "solved"}
    r = pg.execute("SELECT also_flagged_yesterday FROM nba.action_list WHERE day = %s", (AFTER,)).fetchone()
    assert not r["also_flagged_yesterday"]


def test_evening_lists_that_know_coverage_only_up_to_yesterday(go, pg):  # noqa: F811
    go(SLOW, BEFORE)
    go(data(), DAY)
    checks(pg, BEFORE, COVERAGE_BELOW_PLAN="2026-02-12"); checks(pg, DAY, COVERAGE_BELOW_PLAN="2026-02-12")
    assert shown(pg) == {}                              # the same day was judged twice: nothing new is known
    checks(pg, DAY, COVERAGE_BELOW_PLAN=BEFORE)
    assert shown(pg) == {"COVERAGE_BELOW_PLAN": "solved"}


def test_a_changed_limit_does_not_solve_a_problem(go, pg):  # noqa: F811
    go(SLOW, BEFORE)
    new = copy.deepcopy(RULES)
    next(r for r in new["rules"] if r["ruleId"] == "COVERAGE_BELOW_PLAN")["params"]["pace_factor"] = 0.1
    go(SLOW, DAY, new)
    assert shown(pg) == {}


@pytest.mark.parametrize("other,status", [({"area": FAC + "_2"}, "still there"), ({"worker": "bbbbbbbb-2", "area": FAC + "_2"}, "solved")])
def test_a_team_that_moved_to_another_community_is_still_the_same_problem(go, pg, other, status):  # noqa: F811
    go(data(worker_day=[worker(**LATE)]), BEFORE)
    go(data(worker_day=[worker(**LATE, **other)]), DAY)
    got = sorted(r["status"] for r in pg.execute("SELECT status FROM nba.action_list WHERE day = %s AND rule_id = 'LATE_FIRST_DELIVERY'", (DAY,)).fetchall())
    assert got == (["new", "solved"] if status == "solved" else ["new"])


def test_the_penalty_and_the_next_list_never_see_a_solved_problem(go, results, pg):  # noqa: F811
    go(SLOW, BEFORE)
    go(data(), DAY)
    assert shown(pg) == {"COVERAGE_BELOW_PLAN": "solved"}
    assert [str(r["day"]) for r in pg.execute("SELECT day FROM nba.penalty_input").fetchall()] == [BEFORE]
    assert results.previous(RULES, AFTER) == {} and set(results.shown("camp-1", AFTER).values()) == {1}


def test_a_problem_that_a_later_run_of_its_day_took_back_was_never_there(go, pg):  # noqa: F811
    go(SLOW, BEFORE)
    go(data(), BEFORE)
    go(data(), DAY)
    assert shown(pg, BEFORE) == {} and shown(pg) == {}
