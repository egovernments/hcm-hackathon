"""Cases the main tests leave out: the remaining reasons, limits, timing, re-planning and bad input."""
from collections import Counter, defaultdict

import pytest
from fastapi.testclient import TestClient

from app import main, planner
from app.domain import ASSIGNED, UNASSIGNED
from app.sources import load_sample

START = "2026-12-23"


def HEAD(pid):
    return {"X-Programme-Id": pid}


def ask(state, programme_id, start=START, days=3):
    programme = state.programmes[programme_id]
    req = planner.post_request(state, programme.id, programme.cells, start, days, programme.id)
    planner.plan(state)
    return req


def reasons(state, req):
    return {r["reason"]: r["tasks"] for r in planner.feasibility(state, req.id)["reasons"]}


@pytest.fixture
def api():
    main.reset_state()
    return TestClient(main.app)


def post(api, programme_id, start=START, days=3, **extra):
    return api.post("/requests", json={"programme_id": programme_id, "start_date": start, "days": days, **extra},
                    headers=HEAD(programme_id))


# ---------------------------------------------------------------- the reasons not tested elsewhere

def test_out_of_range_when_no_stocked_pick_up_point_is_within_reach():
    state = load_sample()
    for w in state.workers.values():
        w.range_km = 0.01
    req = ask(state, "PRG-POLIO")
    assert set(reasons(state, req)) == {"OUT_OF_RANGE"}
    assert planner.feasibility(state, req.id)["verdict"] == "NOT_DELIVERABLE"


def test_no_qualified_worker_when_nobody_is_trained_for_the_programme():
    state = load_sample()
    for w in state.workers.values():
        w.interventions = [i for i in w.interventions if i != "Bednet"]
    req = ask(state, "PRG-ITN")
    assert set(reasons(state, req)) == {"NO_QUALIFIED_WORKER"}


def test_no_capacity_when_the_window_is_too_short():
    state = load_sample()
    req = ask(state, "PRG-POLIO", days=1)                       # one vaccinator, five visits a day
    visits = Counter((v.worker_id, v.date) for v in state.visits.values())
    assert set(visits.values()) == {5} and {d for _, d in visits} == {START}
    assert set(reasons(state, req)) == {"NO_CAPACITY"}
    assert planner.feasibility(state, req.id)["verdict"] == "PARTLY_DELIVERABLE"
    longer = load_sample()
    assert not reasons(longer, ask(longer, "PRG-POLIO", days=3))      # the same work fits in three days


def test_carrying_limit_is_respected():
    state = load_sample()
    state.workers["WKR-3"].carry_capacity = 2 * state.programmes["PRG-ITN"].carry_units     # two nets a day
    state.facilities["FAC-HUB-1"].stock["ITN"] = 100
    req = ask(state, "PRG-ITN")
    carried = defaultdict(float)
    for t in state.tasks.values():
        if t.state == ASSIGNED:
            carried[(t.worker_id, t.date)] += t.carry_units
    assert carried and all(load <= state.workers[w].carry_capacity for (w, _), load in carried.items())
    assert "NO_CAPACITY" in reasons(state, req)


def test_one_reason_per_task_and_the_most_specific_one_wins():
    state = load_sample()
    state.workers["WKR-1"].cold_chain = False                 # qualified for polio, but cannot keep vaccine cold
    req = ask(state, "PRG-POLIO")
    assert set(reasons(state, req)) == {"NO_COLD_CHAIN"}      # not NO_QUALIFIED_WORKER, although two workers are unqualified
    assert all(t.reason for t in state.tasks.values() if t.state == UNASSIGNED)


# ---------------------------------------------------------------- eligibility through the planner

def test_every_eligible_person_gets_exactly_one_task_and_nobody_else_does():
    state = load_sample()
    ask(state, "PRG-POLIO")
    ask(state, "PRG-SMC")
    polio = {t.member_id for t in state.tasks.values() if t.programme_id == "PRG-POLIO"}
    smc = {t.member_id: t.product for t in state.tasks.values() if t.programme_id == "PRG-SMC"}
    in_smc_area = state.programmes["PRG-SMC"].cells
    for h in state.households.values():
        for m in h.members:
            assert (m.id in polio) == (m.age_months is not None and 0 <= m.age_months < 59)
            age = m.age_months
            wanted = None if age is None else "SPAQ 1" if 3 <= age < 11 else "SPAQ 2" if 12 <= age < 59 else None
            if h.cell in in_smc_area:
                assert smc.get(m.id) == wanted
    assert len(polio) == sum(t.programme_id == "PRG-POLIO" for t in state.tasks.values())


def test_bed_net_quantity_follows_household_size():
    state = load_sample()
    ask(state, "PRG-ITN")
    nets = [t for t in state.tasks.values() if t.programme_id == "PRG-ITN"]
    assert nets
    for t in nets:
        size = state.households[t.household_id].member_count
        assert t.member_id is None and t.quantity == (1 if size <= 3 else 2 if size <= 6 else 3)


def test_a_household_marked_not_planned_gets_no_tasks():
    state = load_sample()
    skipped = next(iter(state.households.values()))
    skipped.planned = False
    ask(state, "PRG-POLIO")
    assert skipped.id not in {t.household_id for t in state.tasks.values()}


# ---------------------------------------------------------------- outcomes, timing and coverage

def test_a_late_delivery_counts_as_delivered_but_not_on_the_planned_day(api):
    post(api, "PRG-POLIO")
    task = next(t for t in api.get("/tasks").json() if t["state"] == "ASSIGNED" and t["date"] == START)
    done = {"status": "ADMINISTRATION_SUCCESS", "date": "2026-12-25"}
    assert api.post(f"/tasks/{task['id']}/outcome", json=done).status_code == 200
    assert api.get("/telemetry").json()["tasks"] == {"completed": 1, "on_planned_date": 0, "reassigned": 0}
    assert api.get("/coverage").json()["combined"]["needs_met"]["delivered"] == 1


def test_a_visit_that_fails_is_recorded_but_does_not_count_as_coverage(api):
    post(api, "PRG-POLIO")
    task = next(t for t in api.get("/tasks").json() if t["state"] == "ASSIGNED")
    for status in ("BENEFICIARY_REFUSED",):
        assert api.post(f"/tasks/{task['id']}/outcome", json={"status": status}).json()["state"] == "DONE"
    figures = api.get("/coverage").json()
    assert figures["combined"]["needs_met"]["delivered"] == 0
    assert figures["combined"]["households_fully_served"]["households"] == 0
    assert api.get("/telemetry").json()["tasks"]["completed"] == 1


def test_a_household_is_fully_served_only_when_everything_it_needs_is_delivered(api):
    for pid in ("PRG-SMC", "PRG-POLIO"):
        post(api, pid)
    tasks = api.get("/tasks").json()
    by_home = defaultdict(list)
    for t in tasks:
        by_home[t["household_id"]].append(t)
    home, needs = next((h, ts) for h, ts in by_home.items() if len(ts) > 1 and all(t["state"] == "ASSIGNED" for t in ts))
    for i, t in enumerate(needs):
        api.post(f"/tasks/{t['id']}/outcome", json={"status": "ADMINISTRATION_SUCCESS", "date": t["date"]})
        served = api.get("/coverage").json()["combined"]["households_fully_served"]["households"]
        assert served == (1 if i == len(needs) - 1 else 0)


def test_outcome_refusals(api):
    post(api, "PRG-ITN")
    tasks = api.get("/tasks").json()
    stuck = next(t for t in tasks if t["state"] == "UNASSIGNED")
    ready = next(t for t in tasks if t["state"] == "ASSIGNED")
    assert api.post(f"/tasks/{stuck['id']}/outcome", json={"status": "DELIVERED"}).status_code == 409
    assert api.post("/tasks/TSK-NOPE/outcome", json={"status": "DELIVERED"}).status_code == 404
    assert api.post(f"/tasks/{ready['id']}/outcome", json={"status": "DELIVERED", "date": "23-12-2026"}).status_code == 400
    assert api.get("/tasks").json() == tasks                                   # nothing changed by the refusals


# ---------------------------------------------------------------- re-planning

def test_finished_work_stays_put_when_another_programme_joins(api):
    post(api, "PRG-POLIO")
    first = [t for t in api.get("/tasks").json() if t["state"] == "ASSIGNED"][:3]
    for t in first:
        api.post(f"/tasks/{t['id']}/outcome", json={"status": "ADMINISTRATION_SUCCESS", "date": t["date"]})
    post(api, "PRG-SMC")
    post(api, "PRG-ITN")
    now = {t["id"]: t for t in api.get("/tasks").json()}
    for t in first:
        kept = now[t["id"]]
        assert kept["state"] == "DONE"
        assert (kept["worker_id"], kept["date"], kept["visit_id"]) == (t["worker_id"], t["date"], t["visit_id"])
    workers = {w["id"]: w for w in api.get("/workers").json()}
    assert all(n <= w["max_visits_per_day"] for w in workers.values() for n in w["visits_by_day"].values())
    for f in api.get("/facilities").json():
        assert all(s["reserved"] <= s["available"] for s in f["stock"])
    assert api.get("/coverage").json()["combined"]["needs_met"]["delivered"] == 3


def test_planning_again_with_nothing_changed_leaves_the_plan_alone(api):
    for pid in ("PRG-SMC", "PRG-ITN", "PRG-POLIO"):
        post(api, pid)
    task = next(t for t in api.get("/tasks").json() if t["state"] == "ASSIGNED")
    api.post(f"/tasks/{task['id']}/outcome", json={"status": "BENEFICIARY_ABSENT", "date": task["date"]})
    before, moved = api.get("/tasks").json(), api.get("/telemetry").json()["tasks"]["reassigned"]
    assert api.post("/plan").json()["changed"] is False
    assert api.get("/tasks").json() == before
    assert api.get("/telemetry").json()["tasks"]["reassigned"] == moved


def test_reassignments_are_counted_when_a_plan_really_changes():
    state = load_sample()
    ask(state, "PRG-SMC")
    was = {t.id: (t.worker_id, t.date) for t in state.tasks.values() if t.state == ASSIGNED}
    ask(state, "PRG-POLIO")
    now = state.tasks
    moved = sum(1 for i, slot in was.items() if now[i].state == ASSIGNED and (now[i].worker_id, now[i].date) != slot)
    assert planner.telemetry(state)["tasks"]["reassigned"] == moved


def test_moving_a_request_moves_its_tasks_and_frees_the_old_days(api):
    made = post(api, "PRG-POLIO").json()
    later = {"start_date": "2026-12-27", "days": 3}
    assert api.put(f"/requests/{made['id']}", json=later, headers=HEAD("PRG-POLIO")).status_code == 200
    dates = {t["date"] for t in api.get("/tasks").json() if t["date"]}
    assert dates and dates <= {"2026-12-27", "2026-12-28", "2026-12-29"}
    for w in api.get("/workers").json():
        assert not set(w["visits_by_day"]) & {"2026-12-23", "2026-12-24", "2026-12-25"}


def test_programmes_with_windows_that_do_not_overlap_are_each_planned_in_their_own(api):
    post(api, "PRG-POLIO", start="2026-12-23", days=2)
    post(api, "PRG-SMC", start="2026-12-26", days=2)
    for t in api.get("/tasks").json():
        if t["date"]:
            polio = t["programme_id"] == "PRG-POLIO"
            assert t["date"] in ({"2026-12-23", "2026-12-24"} if polio else {"2026-12-26", "2026-12-27"})
    visits = [v for w in api.get("/workers").json() for v in api.get(f"/workers/{w['id']}/tasks").json()["visits"]]
    assert visits and all(len({t["programme_id"] for t in v["tasks"]}) == 1 for v in visits)   # no shared day: no shared visit


# ---------------------------------------------------------------- requests: scope and bad input

def test_a_request_can_cover_part_of_a_programmes_area(api):
    whole = post(api, "PRG-POLIO").json()["feasibility"]["tasks"]
    main.reset_state()
    part = post(api, "PRG-POLIO", boundary_codes=["ADMIN_WARD_015"]).json()
    assert 0 < part["feasibility"]["tasks"] < whole
    inside = main.state.programmes["PRG-POLIO"].boundaries["ADMIN_WARD_015"]
    assert all(main.state.households[t["household_id"]].cell in inside for t in api.get("/tasks").json())


def test_a_request_by_cells_reports_households_outside_the_programmes_own_area(api):
    everywhere = sorted(set().union(*[p.cells for p in main.state.programmes.values()]))
    made = post(api, "PRG-SMC", cells=everywhere).json()
    outside = [t for t in api.get("/tasks").json() if t["reason"] == "OUTSIDE_AREA"]
    assert outside and all(t["state"] == "UNASSIGNED" for t in outside)
    assert api.get("/coverage").json()["programmes"][0]["eligible"] == made["feasibility"]["tasks"] - len(outside)


def test_bad_requests_are_refused(api):
    assert post(api, "PRG-NOPE").status_code == 404
    assert post(api, "PRG-SMC", boundary_codes=["ITN_HUB_231"]).status_code == 400        # another programme's code
    assert post(api, "PRG-SMC", days=0).status_code == 422
    assert post(api, "PRG-SMC", days=32).status_code == 422
    assert api.post("/requests", json={"programme_id": "PRG-SMC", "start_date": START}).status_code == 403    # no caller named
    assert api.put("/requests/REQ-NOPE", json={"status": "CANCELLED"}, headers=HEAD("PRG-SMC")).status_code == 404
    assert api.get("/requests/REQ-NOPE/feasibility").status_code == 404
    assert api.get("/workers/WKR-NOPE/tasks").status_code == 404
    assert api.get("/area", params={"res": 5}).status_code == 400
    assert api.get("/requests").json() == [] and api.get("/tasks").json() == []


# ---------------------------------------------------------------- the grid

def test_records_from_two_programmes_in_the_same_20_m_cell_are_listed_for_a_person_to_confirm(api):
    assert api.get("/possible-same-household").json() == []
    a, b, c = list(main.state.households.values())[:3]
    a.source_programme, b.source_programme, c.source_programme = "PRG-SMC", "PRG-ITN", "PRG-SMC"
    b.match_cell = a.match_cell
    found = api.get("/possible-same-household").json()
    assert len(found) == 1 and found[0]["cell"] == a.match_cell
    assert {h["id"] for h in found[0]["households"]} == {a.id, b.id}
    post(api, "PRG-POLIO")
    assert len({t["household_id"] for t in api.get("/tasks").json()} & {a.id, b.id}) == 2      # listed, never merged
    c.match_cell = a.match_cell
    assert len(api.get("/possible-same-household").json()[0]["households"]) == 3
