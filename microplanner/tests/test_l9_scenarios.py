"""L9: scenarios kept by name, compared later, and applied (docs/database.md, Ch 9.12).

The story (tests/fixtures/messy_microplan.csv) with the tests' figures: nets 1,166 (Site Alpha 1) + 975
(Site Beta 1) = 2,141 at 1,250 = 2,676,250; the plan's total cost 2,978,050. A net at 1,000 makes the nets
1,166,000 + 975,000 = 2,141,000, so 535,250 less.
"""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.models import ChangeLog, LocationValue, MicroplanStatus, PlanAssumption
from app.adapters.hcm.boundary import StaticBoundarySource
from app.core.config import get_settings
from app.services.planning.scenarios import MAX_SCENARIOS
from tests.api import ME, create_plan, set_status
from tests.plans import Json, Plan

CHEAP_NETS = [{"key": "net_cost", "location_id": None, "value": 1000}]


@pytest.fixture
def plan(client: TestClient, plan_id: str) -> Plan:
    built = Plan(client, plan_id).story()
    built.build()
    return built


def keep(plan: Plan, name: str, changes: list[dict[str, Any]]) -> Any:
    return plan.client.post(f"{plan.url}/scenarios", json={"name": name, "changes": changes}, headers=ME)


def kept(plan: Plan) -> list[Json]:
    return list(plan._ok(plan.client.get(f"{plan.url}/scenarios", headers=ME)))


def go_ahead(plan: Plan, scenario: Json, reason: str = "Supplier B signed") -> Any:
    url = f"{plan.url}/scenarios/{scenario['id']}/apply"
    return plan.client.post(url, json={"reason": reason}, headers=ME)


def rows(session_factory: sessionmaker[Session], table: Any, plan_id: str) -> int:
    with session_factory() as db:
        return db.scalar(select(func.count()).select_from(table).where(table.microplan_id == plan_id)) or 0


def test_keeping_a_scenario_keeps_only_its_figures(
    plan: Plan, session_factory: sessionmaker[Session]
) -> None:
    values, rates = (rows(session_factory, t, plan.plan_id) for t in (LocationValue, PlanAssumption))
    response = keep(plan, "  Cheap   nets ", CHEAP_NETS)
    assert response.status_code == 201
    saved = response.json()
    assert (saved["name"], saved["changes"], saved["created_by"], saved["applied_at"]) == (
        "Cheap nets",
        [{"key": "net_cost", "location_id": None, "value": 1000.0}],
        "u_91c2",
        None,
    )
    assert [s["name"] for s in kept(plan)] == ["Cheap nets"]
    # the plan itself is as it was: no number, no rate changed
    assert (
        rows(session_factory, LocationValue, plan.plan_id),
        rows(session_factory, PlanAssumption, plan.plan_id),
    ) == (
        values,
        rates,
    )
    assert plan.rates()["net_cost", None]["value"] == 1250
    last = plan.log()[-1]
    assert (last["command"], last["payload"]["name"]) == ("save_scenario", "Cheap nets")


def test_the_same_name_replaces_the_figures(plan: Plan) -> None:
    first = keep(plan, "Nets", CHEAP_NETS).json()
    again = keep(plan, "Nets", [{"key": "net_cost", "location_id": None, "value": 1100}]).json()
    assert again["id"] == first["id"] and again["changes"][0]["value"] == 1100
    assert len(kept(plan)) == 1


def test_going_ahead_gives_what_trying_showed(plan: Plan, session_factory: sessionmaker[Session]) -> None:
    scenario = keep(plan, "Cheap nets", CHEAP_NETS).json()
    tried = plan._ok(plan.client.post(f"{plan.url}/try", json={"changes": CHEAP_NETS}, headers=ME))
    response = go_ahead(plan, scenario)
    assert response.status_code == 200
    totals = {t["field"]: (t["before"], t["after"]) for t in response.json()}
    assert totals["commodity_cost"] == (2676250, 2141000)  # 2,141 nets: 1,250 -> 1,000 each
    assert totals["total_cost"] == (2978050, 2978050 - 535250)
    assert {t["field"]: t["after"] for t in tried["totals"]} == {f: after for f, (_, after) in totals.items()}

    rate = plan.rates()["net_cost", None]
    assert (rate["value"], rate["source"], rate["note"]) == (1000, "user", "Supplier B signed")
    applied = kept(plan)[0]
    assert applied["applied_by"] == "u_91c2" and applied["applied_at"] is not None
    commands = [r["command"] for r in plan.log()]
    assert commands[-3:] == ["set_assumption", "recalculate", "apply_scenario"]


def test_new_figures_for_an_applied_scenario_make_it_open_again(plan: Plan) -> None:
    scenario = keep(plan, "Cheap nets", CHEAP_NETS).json()
    plan._ok(go_ahead(plan, scenario))
    again = keep(plan, "Cheap nets", [{"key": "net_cost", "location_id": None, "value": 900}]).json()
    assert (again["applied_by"], again["applied_at"]) == (None, None)


def test_a_scenario_is_checked_like_any_figure(plan: Plan) -> None:
    assert keep(plan, "x", [{"key": "no_such_rate", "location_id": None, "value": 1}]).status_code == 404
    assert keep(plan, "x", [{"key": "net_cost", "location_id": None, "value": -5}]).status_code == 422
    assert keep(plan, "x", []).status_code == 422
    assert keep(plan, "   ", CHEAP_NETS).status_code == 422
    twice = [CHEAP_NETS[0], {**CHEAP_NETS[0], "value": 900}]
    assert keep(plan, "x", twice).status_code == 422
    assert kept(plan) == []


def test_a_plan_keeps_at_most_ten(plan: Plan) -> None:
    for i in range(MAX_SCENARIOS):
        assert (
            keep(plan, f"Nets {i}", [{"key": "net_cost", "location_id": None, "value": 1000 + i}]).status_code
            == 201
        )
    response = keep(plan, "One more", CHEAP_NETS)
    assert response.status_code == 409 and "at most 10" in response.json()["detail"]
    assert keep(plan, "Nets 3", CHEAP_NETS).status_code == 201  # an existing name is still replaced


def test_going_ahead_needs_a_reason(plan: Plan) -> None:
    scenario = keep(plan, "Cheap nets", CHEAP_NETS).json()
    assert go_ahead(plan, scenario, reason="").status_code == 422
    assert go_ahead(plan, scenario, reason="   ").status_code == 422
    assert plan.rates()["net_cost", None]["value"] == 1250


def test_deleting_a_scenario_changes_nothing_in_the_plan(plan: Plan) -> None:
    scenario = keep(plan, "Cheap nets", CHEAP_NETS).json()
    response = plan.client.delete(f"{plan.url}/scenarios/{scenario['id']}", headers=ME)
    assert response.status_code == 204 and kept(plan) == []
    last = plan.log()[-1]
    assert (last["command"], last["payload"]["name"]) == ("delete_scenario", "Cheap nets")
    assert plan.rates()["net_cost", None]["value"] == 1250
    assert plan.client.delete(f"{plan.url}/scenarios/{scenario['id']}", headers=ME).status_code == 404


def test_a_scenario_of_another_plan_is_not_found(
    plan: Plan, client: TestClient, session_factory: sessionmaker[Session], boundaries: StaticBoundarySource
) -> None:
    scenario = keep(plan, "Cheap nets", CHEAP_NETS).json()
    with session_factory() as db, db.begin():
        other = create_plan(db, boundaries, get_settings().hcm_tenant_id)
    url = f"/microplans/{other}/scenarios/{scenario['id']}"
    assert client.post(f"{url}/apply", json={"reason": "x"}, headers=ME).status_code == 404
    assert client.delete(url, headers=ME).status_code == 404
    assert [s["name"] for s in kept(plan)] == ["Cheap nets"]


def test_scenarios_only_while_the_plan_is_reviewed_and_they_stay_for_the_next_version(
    plan: Plan, session_factory: sessionmaker[Session]
) -> None:
    scenario = keep(plan, "Cheap nets", CHEAP_NETS).json()
    plan._ok(go_ahead(plan, scenario))
    set_status(session_factory, plan.plan_id, MicroplanStatus.FINAL)
    assert keep(plan, "Later", CHEAP_NETS).status_code == 409
    assert go_ahead(plan, scenario).status_code == 409
    assert [s["name"] for s in kept(plan)] == ["Cheap nets"]  # still there to read

    set_status(session_factory, plan.plan_id, MicroplanStatus.ISSUE_REVIEW)  # opened again: version 2
    again = kept(plan)
    assert [s["name"] for s in again] == ["Cheap nets"] and again[0]["applied_at"] is not None
    with session_factory() as db:
        logged = db.scalar(
            select(func.count()).where(
                ChangeLog.microplan_id == plan.plan_id, ChangeLog.command == "apply_scenario"
            )
        )
    assert logged == 1


def test_not_before_the_plan_is_built(client: TestClient, plan_id: str) -> None:
    unbuilt = Plan(client, plan_id)
    response = unbuilt.client.post(
        f"{unbuilt.url}/scenarios", json={"name": "x", "changes": CHEAP_NETS}, headers=ME
    )
    assert response.status_code == 409
