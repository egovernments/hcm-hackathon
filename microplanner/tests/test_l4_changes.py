"""Changing numbers and rates of a built plan, and accepting a suggestion (Ch 8.7, 9.5 and 11.5)."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.models import IssueSeverity, IssueType, Microplan, MicroplanStatus
from app.adapters.hcm.boundary import StaticBoundarySource
from app.core.config import get_settings
from app.services.issues.commands import NewIssue, raise_issue
from tests.api import ME, create_plan, set_status
from tests.plans import Plan

ALL = ("population", "households", "nets", "bales", "teams", "agents", "days", "trips")


@pytest.fixture
def plan(client: TestClient, plan_id: str) -> Plan:
    """The story, built."""
    built = Plan(client, plan_id).story()
    built.build()
    return built


def test_a_new_population(plan: Plan) -> None:
    """Ch 8.7: Kalgoa 1 has 1,040 people, not 900."""
    beta = plan.place("Site Beta 1")
    place = plan.override("Kalgoa 1", "population", 1040, "  Counted again  in March ")
    number = place["numbers"]["population"]
    assert (number["file_value"], number["user_value"], number["final_value"]) == (900, 1040, 1040)
    assert (number["user_reason"], number["updated_by"]) == ("Counted again in March", "u_91c2")
    assert plan.finals("Kalgoa 1", "households", "nets") == [208, 520]
    assert plan.finals("Site Alpha 1", *ALL) == [2471, 494, 1236, 25, 1, 2, 6, 13]  # urban: 90 a team-day
    assert plan.place("Site Beta 1") == beta

    mine, engine = plan.log()[-2:]
    assert (mine["command"], mine["before"], mine["after"], mine["reason"]) == (
        "set_override", 900, 1040, "Counted again in March",
    )  # fmt: skip
    assert mine["target_id"] == f"{place['id']}:population"
    assert (engine["command"], engine["actor_type"], engine["payload"]["after_seq"]) == (
        "recalculate", "system", mine["seq"],
    )  # fmt: skip
    site = plan.place("Site Alpha 1")["id"]
    assert {"location": site, "field": "bales", "before": 24, "after": 25} in engine["payload"]["changed"]
    # the village: households, nets, team-days; its site: those 4 sums, bales, trips and 3 costs
    assert engine["payload"]["changed_count"] == len(engine["payload"]["changed"]) == 12


def test_choose_another_version(plan: Plan) -> None:
    plan.override("Kalgoa 1", "population", 1040)
    assert plan.choose("Kalgoa 1", "population", "file")["numbers"]["population"]["final_value"] == 900
    assert plan.finals("Site Alpha 1", *ALL) == [2331, 466, 1166, 24, 1, 2, 6, 12]
    assert plan.log()[-2]["command"] == "choose_value"
    number = plan.choose("Kalgoa 1", "population", "user")["numbers"]["population"]
    assert (number["final_value"], number["user_reason"]) == (1040, "test")
    assert plan.patch("Kalgoa 1", "population", choose="computed").status_code == 409
    assert plan.patch("Kalgoa 1", "households", choose="user").status_code == 409


def test_a_calculated_number_can_be_replaced(plan: Plan) -> None:
    """A user's 2 teams stay when the inputs change, but are marked."""
    plan.override("Site Alpha 1", "teams", 2, "Two teams are paid")
    assert plan.finals("Site Alpha 1", "agents", "days") == [4, 3]  # 5.17 team-days by 2 teams
    plan.override("Dembe", "population", 9000)
    teams = plan.number("Site Alpha 1", "teams")
    assert (teams["computed_value"], teams["final_value"], teams["flags"]) == (3, 2, ["stale_user_value"])
    plan.choose("Site Alpha 1", "teams", "computed")
    teams = plan.number("Site Alpha 1", "teams")
    assert (teams["final_value"], teams["user_value"], teams["flags"]) == (3, 2, [])


def test_totals_come_from_one_level(plan: Plan) -> None:
    """The template says: population from the villages, bales from the sites. Never both."""
    plan.override("Site Alpha 1", "population", 9999)
    plan.override("Site Alpha 1", "bales", 30)
    totals = {t["field"]: t["value"] for t in plan.client.get(f"{plan.url}/plan").json()["totals"]}
    assert (totals["population"], totals["bales"]) == (4281, 50)
    assert "days" not in totals


def test_a_value_the_file_does_not_have(plan: Plan) -> None:
    number = plan.override("Dembe", "terrain", "hilly")["numbers"]["terrain"]
    assert (number["final_value"], number["file_value"], number["chosen"]) == ("hilly", None, "user")
    assert plan.log()[-1]["command"] == "set_override"  # nothing depends on it


@pytest.mark.parametrize(
    ("place", "field", "body"),
    [
        ("Kalgoa 1", "population", {"value": -1}),
        ("Kalgoa 1", "population", {"value": 1.5}),
        ("Kalgoa 1", "population", {"value": True}),
        ("Kalgoa 1", "population", {"value": "1040"}),
        ("Kalgoa 1", "population", {}),
        ("Kalgoa 1", "population", {"value": None}),
        ("Kalgoa 1", "population", {"value": 5, "choose": "file"}),
        ("Kalgoa 1", "population", {"value": 5, "reason": ""}),
        ("Kalgoa 1", "population", {"value": 5, "reason": "  "}),
        ("Kalgoa 1", "population", {"choose": "engine"}),
        ("Kalgoa 1", "final_value", {"value": 5}),
        ("Kalgoa 1", "transport_mode", {"value": "tricycle"}),
        ("Site Alpha 1", "transport_mode", {"value": "rocket"}),
        ("HA Alpha", "population", {"value": 5}),
    ],
)
def test_numbers_that_are_refused(plan: Plan, place: str, field: str, body: dict[str, Any]) -> None:
    rows = len(plan.log())
    assert plan.patch(place, field, **body).status_code == 422
    assert len(plan.log()) == rows


def test_numbers_change_only_during_the_review(plan: Plan, session_factory: sessionmaker[Session]) -> None:
    plan.reopen()
    assert plan.patch("Kalgoa 1", "population", value=5).status_code == 409
    set_status(session_factory, plan.plan_id, MicroplanStatus.FINAL)
    assert plan.patch("Kalgoa 1", "population", value=5).status_code == 409
    assert plan.patch_rate("nets_per_bale", 40).status_code == 409


# ---------------------------------------------------------------- rates
def test_a_new_rate(plan: Plan) -> None:
    """Ch 9.5: 40 nets per bale."""
    plan.rate("nets_per_bale", 40, note="Supplier B")
    assert plan.finals("Site Alpha 1", "bales", "trips") == [30, 15]
    assert plan.finals("Site Beta 1", "bales", "trips") == [25, 13]
    rate = plan.rates()["nets_per_bale", None]
    assert (rate["value"], rate["default_value"], rate["source"], rate["is_confirmed"], rate["note"]) == (
        40, 50, "user", True, "Supplier B",
    )  # fmt: skip
    mine, engine = plan.log()[-2:]
    assert (mine["command"], mine["field"], mine["before"], mine["after"]) == (
        "set_assumption", "nets_per_bale", 50, 40,
    )  # fmt: skip
    assert engine["payload"]["changed_count"] == 8  # bales, trips, and so transport and total cost: 2 sites
    assert plan.finals("Site Alpha 1", "transport_cost", "total_cost") == [58500, 1624000]

    plan.rate("nets_per_bale", None)
    assert plan.finals("Site Alpha 1", "bales", "trips") == [24, 12]
    rate = plan.rates()["nets_per_bale", None]
    assert (rate["value"], rate["source"], rate["is_confirmed"]) == (50, "template", False)
    assert rate["note"] == "supplier-specific; confirm"


def test_confirm_a_rate_without_changing_it(plan: Plan) -> None:
    plan.rate("people_per_net", 2)
    rate = plan.rates()["people_per_net", None]
    assert (rate["is_confirmed"], rate["source"], rate["changed_by"]) == (True, "template", "u_91c2")
    assert plan.log()[-1]["command"] == "set_assumption"  # and no recalculation


def test_the_rate_of_one_health_area(plan: Plan) -> None:
    alpha = plan.place("Site Alpha 1")
    plan.rate("people_per_household", 6, area="HA Beta")
    assert plan.finals("Mouroum", "households") == [200]
    assert plan.finals("Site Beta 1", "households") == [325]
    assert plan.place("Site Alpha 1") == alpha
    assert plan.log()[-2]["payload"] == {"location": plan.place("HA Beta")["id"], "was": None}

    plan.rate("people_per_household", 4)  # the plan's rate does not change Beta any more
    assert plan.finals("Kalgoa 1", "households") == [225] and plan.finals("Mouroum", "households") == [200]
    plan.rate("people_per_household", None, area="HA Beta")
    assert plan.finals("Mouroum", "households") == [300]
    assert ("people_per_household", "HA Beta") not in plan.rates()
    assert plan.patch_rate("people_per_household", None, area="HA Beta").status_code == 409


def test_the_sites_of_a_health_area_use_its_rate(plan: Plan) -> None:
    plan.rate("nets_per_bale", 40, area="HA Beta")
    assert plan.finals("Site Beta 1", "bales", "trips") == [25, 13]
    assert plan.finals("Site Alpha 1", "bales", "trips") == [24, 12]


def test_the_capacity_of_a_vehicle_is_a_rate(plan: Plan) -> None:
    plan.rate("vehicle.motorbike.bales_per_trip", 4)
    assert plan.finals("Site Alpha 1", "trips") == [6]


@pytest.mark.parametrize("value", [0, -1, 0.0001, 10**13, True, "40"])
def test_rates_that_are_refused(plan: Plan, value: Any) -> None:
    assert plan.patch_rate("nets_per_bale", value).status_code == 422


def test_rates_only_for_the_plan_or_a_health_area(plan: Plan) -> None:
    assert plan.patch_rate("nets_per_bale", 40, area="Kalgoa 1").status_code == 422
    assert plan.patch_rate("nets_per_bale", 40, area="Site Alpha 1").status_code == 422
    assert plan.patch_rate("bales_per_net", 40).status_code == 404
    assert plan.client.patch(f"{plan.url}/rates/nets_per_bale", json={}, headers=ME).status_code == 422


def test_rates_can_be_set_before_the_plan_is_built(client: TestClient, plan_id: str) -> None:
    plan = Plan(client, plan_id)
    plan.rate("nets_per_bale", 40)
    plan.story().build()
    assert plan.finals("Site Alpha 1", "bales") == [30]


# ---------------------------------------------------------------- Accept
def test_accept_runs_the_suggested_fix(plan: Plan) -> None:
    alpha, beta = plan.issues("transport_suggestion")
    # 2 trips x 2 x 10 km x 300 x 1.3 = 15,600; 12 x 2 x 10 x 150 x 1.3 = 46,800
    assert alpha["message"] == (
        "Site Alpha 1: 24 bales by motorbike = 12 trips; tricycle needs 2, "
        "transport cost 15,600 instead of 46,800."
    )
    assert (alpha["severity"], alpha["location_id"]) == ("info", plan.place("Site Alpha 1")["id"])
    decided = plan.decide(alpha, "accepted")
    assert decided.status_code == 200 and decided.json()["status"] == "accepted"
    assert plan.finals("Site Alpha 1", "transport_mode", "trips") == ["tricycle", 2]
    assert plan.number("Site Alpha 1", "transport_mode")["user_reason"] == alpha["message"]
    decision, change, engine = plan.log()[-3:]
    assert [r["command"] for r in (decision, change, engine)] == [
        "decide_issue",
        "set_override",
        "recalculate",
    ]
    assert decision["issue_id"] == change["issue_id"] == alpha["id"]
    assert [i["id"] for i in plan.issues("transport_suggestion") if i["status"] == "open"] == [beta["id"]]


def test_reject_changes_nothing_and_the_issue_stays_away(plan: Plan) -> None:
    alpha = plan.issues("transport_suggestion")[0]
    assert plan.decide(alpha, "rejected", "No tricycle there").status_code == 200
    assert plan.finals("Site Alpha 1", "transport_mode") == ["motorbike"]
    plan.override("Kalgoa 1", "population", 1040)  # the checks run again
    [_, rejected] = plan.issues("transport_suggestion")
    assert (rejected["status"], rejected["message"]) == ("rejected", alpha["message"])


def test_an_open_suggestion_follows_the_numbers(plan: Plan) -> None:
    plan.override("Kalgoa 1", "population", 1040)
    assert "25 bales by motorbike = 13 trips" in plan.issues("transport_suggestion")[0]["message"]
    plan.override("Site Alpha 1", "transport_mode", "pickup")
    issues = {i["location_id"]: i for i in plan.issues("transport_suggestion")}
    closed = issues[plan.place("Site Alpha 1")["id"]]
    assert (closed["status"], closed["decided_by"]) == ("accepted", "engine")


def test_a_fix_that_cannot_run_leaves_the_issue_open(
    plan: Plan, session_factory: sessionmaker[Session]
) -> None:
    suggestion = plan.issues("transport_suggestion")[0]
    plan.reopen()
    assert plan.decide(suggestion, "accepted").status_code == 409
    assert plan.issues("transport_suggestion")[0]["status"] == "open"
    with session_factory() as db:
        raise_issue(
            db,
            plan.plan_id,
            NewIssue(
                type=IssueType.SUGGESTION,
                severity=IssueSeverity.INFO,
                rule="later",
                message="Hire a truck",
                dedupe_key="later",
                suggested_fix={"command": "hire_a_truck"},
            ),
        )
        db.commit()
    assert plan.decide(plan.issues("later")[0], "accepted").status_code == 409
    assert plan.decide(plan.issues("later")[0], "rejected").status_code == 200


# ---------------------------------------------------------------- whose plan
def test_places_of_another_plan(
    plan: Plan, session_factory: sessionmaker[Session], boundaries: StaticBoundarySource
) -> None:
    with session_factory() as db:
        other = Plan(plan.client, create_plan(db, boundaries, get_settings().hcm_tenant_id))
    other.story().build()
    place, area = plan.place("Kalgoa 1")["id"], plan.place("HA Beta")["id"]
    url = f"{other.url}/plan/locations/{place}"
    assert plan.client.get(url).status_code == 404
    body = {"value": 5, "reason": "x"}
    assert plan.client.patch(f"{url}/values/population", json=body, headers=ME).status_code == 404
    rate = {"value": 40, "location_id": area}
    assert plan.client.patch(f"{other.url}/rates/nets_per_bale", json=rate, headers=ME).status_code == 404
    other.rate("nets_per_bale", 40)
    other.override("Kalgoa 1", "population", 5)
    assert plan.finals("Site Alpha 1", "bales", "population") == [24, 2331]


def test_a_plan_of_another_tenant_is_missing(plan: Plan, session_factory: sessionmaker[Session]) -> None:
    place = plan.place("Kalgoa 1")["id"]
    with session_factory() as db:
        db.get_one(Microplan, plan.plan_id).tenant_id = "other"
        db.commit()
    number = {"value": 5, "reason": "x"}
    calls = [
        ("GET", "plan", None),
        ("POST", "plan", None),
        ("POST", "plan/reopen", None),
        ("GET", "plan/locations", None),
        ("GET", f"plan/locations/{place}", None),
        ("PATCH", f"plan/locations/{place}/values/population", number),
        ("GET", "rates", None),
        ("PATCH", "rates/nets_per_bale", {"value": 40}),
    ]
    for method, path, body in calls:
        response = plan.client.request(method, f"{plan.url}/{path}", json=body, headers=ME)
        assert response.status_code == 404, path
