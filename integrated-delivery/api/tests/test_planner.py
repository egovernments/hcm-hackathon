from collections import Counter

import pytest

from app import planner
from app.domain import ASSIGNED, UNASSIGNED
from app.sources import load_sample

START = "2026-12-23"


@pytest.fixture
def planned():
    state = load_sample()
    everywhere = set().union(*[p.cells for p in state.programmes.values()])
    for programme_id in state.programmes:
        planner.post_request(state, programme_id, everywhere, START, 3, programme_id)
    planner.plan(state, START, 3)
    return state


def test_no_task_is_left_without_an_answer(planned):
    assert all(t.state in (ASSIGNED, UNASSIGNED) for t in planned.tasks.values())
    assert all(t.reason for t in planned.tasks.values() if t.state == UNASSIGNED)


def test_vaccine_tasks_go_only_to_workers_with_cold_chain(planned):
    polio = [t for t in planned.tasks.values() if t.intervention == "POLIO" and t.state == ASSIGNED]
    assert polio
    assert all(planned.workers[t.worker_id].cold_chain for t in polio)


def test_tasks_go_only_to_qualified_workers(planned):
    for t in planned.tasks.values():
        if t.state == ASSIGNED:
            assert t.intervention in planned.workers[t.worker_id].interventions


def test_worker_limits_and_stock_are_respected(planned):
    visits = Counter((v.worker_id, v.date) for v in planned.visits.values())
    for (worker_id, _), n in visits.items():
        assert n <= planned.workers[worker_id].max_visits_per_day
    used = Counter()
    for v in planned.visits.values():
        for p in v.pickups:
            used[(p["facility_id"], p["product"])] += p["quantity"]
    for (facility_id, product), quantity in used.items():
        assert quantity <= planned.facilities[facility_id].stock[product]


def test_short_bed_net_stock_is_reported_as_the_reason(planned):
    itn = next(r for r in planned.requests.values() if r.programme_id == "PRG-ITN")
    answer = planner.feasibility(planned, itn.id)
    assert answer["verdict"] == "PARTLY_DELIVERABLE"
    assert "STOCK_SHORT" in {r["reason"] for r in answer["reasons"]}


def test_household_outside_a_programmes_boundaries_is_reported(planned):
    smc = next(r for r in planned.requests.values() if r.programme_id == "PRG-SMC")
    assert "OUTSIDE_AREA" in {r["reason"] for r in planner.feasibility(planned, smc.id)["reasons"]}


def test_some_visits_deliver_more_than_one_programme(planned):
    assert any(len({planned.tasks[i].programme_id for i in v.task_ids}) > 1 for v in planned.visits.values())


def test_planning_again_changes_nothing(planned):
    before = {t.id: (t.state, t.worker_id, t.date) for t in planned.tasks.values()}
    planner.plan(planned, START, 3)
    assert before == {t.id: (t.state, t.worker_id, t.date) for t in planned.tasks.values()}


def test_coverage_is_per_programme_and_combined(planned):
    done = [t for t in planned.tasks.values() if t.state == ASSIGNED and t.programme_id == "PRG-POLIO"]
    for t in done:
        planner.record_outcome(planned, t.id, "ADMINISTRATION_SUCCESS", t.date)
    figures = planner.coverage(planned)
    polio = next(p for p in figures["programmes"] if p["programme_id"] == "PRG-POLIO")
    smc = next(p for p in figures["programmes"] if p["programme_id"] == "PRG-SMC")
    assert polio["coverage"] == 1.0 and smc["coverage"] == 0.0
    assert 0 < figures["combined"]["needs_met"]["value"] < 1
    assert figures["combined"]["households_fully_served"]["note"]


def test_no_cold_chain_reason_when_the_only_vaccinator_loses_it():
    state = load_sample()
    state.workers["WKR-1"].cold_chain = False
    polio = state.programmes["PRG-POLIO"]
    req = planner.post_request(state, polio.id, polio.cells, START, 3, polio.id)
    planner.plan(state, START, 3)
    assert {r["reason"] for r in planner.feasibility(state, req.id)["reasons"]} == {"NO_COLD_CHAIN"}
