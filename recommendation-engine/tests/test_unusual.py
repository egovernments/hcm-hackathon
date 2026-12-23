"""Which problems of a team count: over the limit of the rule, and unusual among the teams of the campaign that day."""
import pytest
from conftest import DAY, FAC, RULES, area, data, worker

from engine import evaluate, store

LATE = "LATE_SYNC"


def rows(d):
    sig, F = evaluate.signals(d, RULES, DAY)
    return evaluate.actions(sig, F, RULES, {}), F


def teams(late_hours, others=39, usual=1):
    """One team that is late, and other teams of the same campaign."""
    return data(given=390, worker_day=[worker(worker="late-one", lag_hours=late_hours)] + [worker(worker=f"team-{i}", lag_hours=usual + i % 3) for i in range(others)])


def late(d):
    return [r["workers"] for r in rows(d)[0] if r["rule"] == LATE]


def test_a_late_team_counts_only_when_it_is_unusual():
    assert late(teams(60)) == [["late-one"]]
    assert late(teams(60, usual=58)) == []            # nearly all teams are this late today: not a problem of this team
    assert late(teams(20)) == []                      # unusual, but not over the limit of the rule


def test_with_few_teams_the_limit_decides_alone():
    assert sorted(late(teams(60, others=5, usual=50))) == [["late-one"]] + [[f"team-{i}"] for i in range(5)]


def test_a_team_over_the_limit_but_not_unusual_is_not_called_solved():
    _, F = rows(teams(60, usual=58))
    assert LATE not in evaluate.checked(F[FAC], F["_run"], RULES, DAY)
    _, F = rows(teams(1))
    assert evaluate.checked(F[FAC], F["_run"], RULES, DAY)[LATE] == DAY


def test_low_coverage_counts_even_when_all_facilities_are_behind():
    many = [f"IN_X_1_1_{i}" for i in range(1, 41)]
    d = data(projects=[{"project_id": c, "facility": c} for c in many], targets=[{"code": c, "target": 400} for c in many], area_day=[area(project_id=c) for c in many],
             facility_day=[{"project_id": c, "day": DAY, "given": 100, "children_today": 100, "repeats": 0} for c in many], area_total=[])
    assert len({r["facility"] for r in rows(d)[0] if r["rule"] == "COVERAGE_BELOW_PLAN"}) == 40


@pytest.mark.parametrize("others, words", [(39, "more than 24 hours, and unusual for this campaign today"), (5, "more than 24 hours")])
def test_the_supervisor_reads_why_the_team_is_in_the_list(others, words):
    r, F = rows(teams(60, others))
    run = {k: "" for k in ("campaign_number", "campaign_type", "day", "run_id", "rules_hash")}
    assert {x["rule_limit"] for x in store.output_rows(run, RULES, 3, [x for x in r if x["rule"] == LATE], {})} == {words}
