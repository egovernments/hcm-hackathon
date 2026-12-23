"""L9 phase D: try it out, previews of changes by hand, vehicles by cost and access.

Numbers of the story (tests/fixtures/messy_microplan.csv), example master data, dirt road, depot 10 km:
Site Alpha 1 has 24 bales, 12 motorbike trips, transport 12 x 2 x 10 x 150 x 1.3 = 46,800;
Site Beta 1 has 20 bales, 10 trips, 39,000. The plan: transport 85,800, total 2,978,050.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.models import (
    CampaignTemplate,
    ChangeLog,
    Issue,
    LocationValue,
    Microplan,
    PlanAssumption,
)
from app.core.config import get_settings
from app.services.suggestions.vehicles import VehicleOption, better_vehicle
from app.services.templates.sync import sync_templates
from tests.api import ME
from tests.plans import Plan

Json = dict[str, Any]
FIXTURES = Path(__file__).parent / "fixtures"
MOTORBIKE_KM = "vehicle.motorbike.cost_per_km"


@pytest.fixture
def plan(client: TestClient, plan_id: str) -> Plan:
    story = Plan(client, plan_id).story()
    story.build()
    return story


def post_try(plan: Plan, *changes: Json) -> Any:
    return plan.client.post(f"{plan.url}/try", json={"changes": list(changes)}, headers=ME)


def tried(plan: Plan, *changes: Json) -> Json:
    response = post_try(plan, *changes)
    assert response.status_code == 200, response.text
    return dict(response.json())


def apply(plan: Plan, *changes: Json, reason: str = "Rainy season") -> Any:
    body = {"changes": list(changes), "reason": reason}
    return plan.client.post(f"{plan.url}/rates/apply", json=body, headers=ME)


def change(key: str, value: float | None, location_id: str | None = None) -> Json:
    return {"key": key, "location_id": location_id, "value": value}


def totals(rows: list[Json]) -> dict[str, tuple[float, float]]:
    return {t["field"]: (t["before"], t["after"]) for t in rows}


def summary(plan: Plan) -> Json:
    return dict(plan.client.get(f"{plan.url}/plan").json())


def row_counts(sessions: sessionmaker[Session], plan_id: str) -> dict[str, int]:
    with sessions() as db:
        return {
            model.__tablename__: db.scalar(
                select(func.count()).select_from(model).where(model.microplan_id == plan_id)
            )
            or 0
            for model in (ChangeLog, PlanAssumption, LocationValue, Issue)
        }


# ---------------------------------------------------------------- try it out
def test_trying_a_rate_calculates_without_storing_anything(
    plan: Plan, session_factory: sessionmaker[Session]
) -> None:
    """Motorbikes at 200 a km: Alpha 12 x 2 x 10 x 200 x 1.3 = 62,400; Beta 10 x ... = 52,000."""
    stored = row_counts(session_factory, plan.plan_id)
    seen = tried(plan, change(MOTORBIKE_KM, 200))
    assert row_counts(session_factory, plan.plan_id) == stored
    assert plan.finals("Site Alpha 1", "transport_cost") == [46800]
    assert plan.rates()[MOTORBIKE_KM, None]["value"] == 150

    now = {t["field"]: t["value"] for t in summary(plan)["totals"]}
    assert {f: before for f, (before, _) in totals(seen["totals"]).items()} == now
    assert totals(seen["totals"])["transport_cost"] == (85800, 114400)
    assert totals(seen["totals"])["total_cost"] == (2978050, 2978050 + 28600)
    assert totals(seen["totals"])["population"] == (4281, 4281)
    assert seen["currency"] == "XAF"
    assert [a["name"] for a in seen["areas"]] == ["HA Alpha", "HA Beta"]
    alpha, beta = seen["sites"]
    assert (alpha["name"], beta["name"]) == ("Site Alpha 1", "Site Beta 1")  # the bigger change first
    assert {c["field"]: (c["before"], c["after"]) for c in alpha["changes"]} == {
        "transport_cost": (46800, 62400),
        "total_cost": (1612300, 1612300 + 15600),
    }
    assert alpha["health_area_id"] == plan.place("HA Alpha")["id"]


def test_trying_a_rate_of_one_health_area(plan: Plan) -> None:
    seen = tried(plan, change(MOTORBIKE_KM, 200, plan.place("HA Beta")["id"]))
    assert totals(seen["totals"])["transport_cost"] == (85800, 85800 + 13000)
    assert [a["name"] for a in seen["areas"]] == ["HA Beta"]
    assert [s["name"] for s in seen["sites"]] == ["Site Beta 1"]


def test_nothing_tried_changes_nothing(plan: Plan) -> None:
    seen = tried(plan)
    assert all(before == after for before, after in totals(seen["totals"]).values())
    assert (seen["areas"], seen["sites"]) == ([], [])


def test_applying_gives_exactly_what_was_tried(plan: Plan) -> None:
    beta = plan.place("HA Beta")["id"]
    changes = (change(MOTORBIKE_KM, 200), change("net_cost", 1300, beta), change("nets_per_bale", 40))
    seen = tried(plan, *changes)
    logged = len(plan.log())

    response = apply(plan, *changes, reason="Rainy season")
    assert response.status_code == 200, response.text
    assert totals(response.json()) == totals(seen["totals"])
    after = summary(plan)
    assert {t["field"]: t["value"] for t in after["totals"]} == {
        f: a for f, (_, a) in totals(seen["totals"]).items()
    }
    by_area = {a["location_id"]: a["values"] for a in after["areas"]}
    for area in seen["areas"]:
        assert by_area[area["location_id"]] == {t["field"]: t["after"] for t in area["totals"]}
    for site in seen["sites"]:
        numbers = plan.place(site["name"])["numbers"]
        assert {c["field"]: numbers[c["field"]]["final_value"] for c in site["changes"]} == {
            c["field"]: c["after"] for c in site["changes"]
        }

    new = plan.log()[logged:]
    assert [r["command"] for r in new] == ["set_assumption"] * 3 + ["recalculate"]
    assert {r["reason"] for r in new[:3]} == {"Rainy season"}
    assert plan.rates()["net_cost", "HA Beta"]["value"] == 1300
    assert plan.rates()["net_cost", None]["value"] == 1250


@pytest.mark.parametrize(
    ("bad", "status"),
    [
        (change("no_such_rate", 1), 404),
        (change(MOTORBIKE_KM, 0), 422),
        (change(MOTORBIKE_KM, 1, "loc_nothere"), 404),
        ({"key": MOTORBIKE_KM, "value": "200"}, 422),
    ],
)
def test_what_cannot_be_tried(plan: Plan, bad: Json, status: int) -> None:
    assert post_try(plan, bad).status_code == status
    assert apply(plan, bad).status_code == status


def test_a_rate_is_tried_for_the_plan_or_a_health_area_once(plan: Plan) -> None:
    village = plan.place("Kalgoa 1")["id"]
    assert post_try(plan, change(MOTORBIKE_KM, 1, village)).status_code == 422
    assert post_try(plan, change(MOTORBIKE_KM, 1), change(MOTORBIKE_KM, 2)).status_code == 422
    too_many = [change(MOTORBIKE_KM, 1 + n / 1000) for n in range(301)]
    assert post_try(plan, *too_many).status_code == 422


def test_applying_needs_a_reason_and_a_change(plan: Plan) -> None:
    assert apply(plan, change(MOTORBIKE_KM, 200), reason="").status_code == 422
    assert apply(plan, change(MOTORBIKE_KM, 200), reason="   ").status_code == 422
    assert apply(plan).status_code == 422
    assert plan.rates()[MOTORBIKE_KM, None]["value"] == 150


def test_only_a_plan_under_review_can_be_tried(client: TestClient, plan_id: str) -> None:
    unbuilt = Plan(client, plan_id)
    assert post_try(unbuilt, change(MOTORBIKE_KM, 200)).status_code == 409
    assert apply(unbuilt, change(MOTORBIKE_KM, 200)).status_code == 409


# ---------------------------------------------------------------- previews of changes by hand
def test_a_preview_of_a_number_is_what_the_change_does(
    plan: Plan, session_factory: sessionmaker[Session]
) -> None:
    stored = row_counts(session_factory, plan.plan_id)
    url = f"{plan.url}/plan/locations/{plan.place('Site Alpha 1')['id']}/values/transport_mode/preview"
    body = {"value": "tricycle", "reason": "Cheaper"}
    response = plan.client.post(url, json=body, headers=ME)
    assert response.status_code == 200, response.text
    seen = totals(response.json()["totals"])
    assert seen["transport_cost"] == (85800, 85800 - 31200)  # 2 x 2 x 10 x 300 x 1.3 = 15,600
    assert row_counts(session_factory, plan.plan_id) == stored
    assert plan.finals("Site Alpha 1", "transport_mode") == ["motorbike"]

    plan.override("Site Alpha 1", "transport_mode", "tricycle", "Cheaper")
    assert {t["field"]: t["value"] for t in summary(plan)["totals"]} == {f: a for f, (_, a) in seen.items()}


def test_a_preview_of_a_move_is_what_the_move_does(
    plan: Plan, session_factory: sessionmaker[Session]
) -> None:
    stored = row_counts(session_factory, plan.plan_id)
    url = f"{plan.url}/plan/locations/{plan.place('Dembe')['id']}/preview"
    body = {"served_by_id": plan.place("Site Beta 1")["id"], "reason": "Closer"}
    response = plan.client.post(url, json=body, headers=ME)
    assert response.status_code == 200, response.text
    seen = totals(response.json()["totals"])
    assert seen["population"] == (4281, 4281)
    assert row_counts(session_factory, plan.plan_id) == stored
    assert plan.place("Dembe")["site_name"] == "Site Alpha 1"

    plan.move("Dembe", "Site Beta 1", "Closer")
    assert {t["field"]: t["value"] for t in summary(plan)["totals"]} == {f: a for f, (_, a) in seen.items()}


def test_a_preview_is_refused_like_the_change(plan: Plan) -> None:
    site = plan.place("Site Alpha 1")["id"]
    url = f"{plan.url}/plan/locations/{site}/values/transport_mode/preview"
    assert plan.client.post(url, json={"value": "rocket", "reason": "x"}, headers=ME).status_code == 422
    move = f"{plan.url}/plan/locations/{plan.place('Dembe')['id']}/preview"
    assert (
        plan.client.post(move, json={"served_by_id": "loc_nothere", "reason": "x"}, headers=ME).status_code
        == 404
    )


# ---------------------------------------------------------------- vehicles of a site
def vehicles(plan: Plan, name: str) -> Any:
    return plan.client.get(f"{plan.url}/plan/locations/{plan.place(name)['id']}/vehicles")


def options(plan: Plan, name: str) -> list[tuple[Any, ...]]:
    response = vehicles(plan, name)
    assert response.status_code == 200, response.text
    return [
        (o["vehicle"], o["trips"], o["transport_cost"], o["allowed"], o["reason"]) for o in response.json()
    ]


def test_the_vehicles_of_a_site_by_cost_on_a_dirt_road(plan: Plan) -> None:
    """24 bales, 10 km, dirt road (x 1.3). A canoe can't go by road."""
    assert options(plan, "Site Alpha 1") == [
        ("cart", 3, 3900, True, None),  # 3 x 2 x 10 x 50 x 1.3
        ("tricycle", 2, 15600, True, None),
        ("pickup", 2, 23400, True, None),
        ("truck_6t", 1, 26000, True, None),
        ("motorbike", 12, 46800, True, None),
        ("canoe", 2, 20800, False, "not on a dirt road"),
    ]
    current = [o["vehicle"] for o in vehicles(plan, "Site Alpha 1").json() if o["is_current"]]
    assert current == ["motorbike"]
    assert vehicles(plan, "Kalgoa 1").status_code == 422


def test_the_vehicles_of_a_site_on_a_paved_road(plan: Plan) -> None:
    plan.override("Site Alpha 1", "access", "paved")
    assert options(plan, "Site Alpha 1") == [
        ("tricycle", 2, 12000, True, None),  # 2 x 2 x 10 x 300 x 1.0
        ("pickup", 2, 18000, True, None),
        ("truck_6t", 1, 20000, True, None),
        ("motorbike", 12, 36000, True, None),
        ("cart", 3, 3000, False, "not on a paved road"),
        ("canoe", 2, 16000, False, "not on a paved road"),
    ]


# ---------------------------------------------------------------- the transport suggestion
def suggestion_for(plan: Plan, site: str) -> Json | None:
    site_id = plan.place(site)["id"]
    found = [i for i in plan.issues("transport_suggestion") if i["location_id"] == site_id]
    return found[0] if found and found[0]["status"] == "open" else None


def test_the_suggestion_takes_the_cheapest_vehicle_the_road_allows(plan: Plan) -> None:
    """Seasonal road (x 1.6): no tricycle; a pickup is 2 x 2 x 10 x 450 x 1.6 = 28,800, not 57,600."""
    plan.override("Site Alpha 1", "access", "seasonal_only")
    issue = suggestion_for(plan, "Site Alpha 1")
    assert issue is not None
    assert issue["message"] == (
        "Site Alpha 1: 24 bales by motorbike = 12 trips; pickup needs 2, "
        "transport cost 28,800 instead of 57,600."
    )
    assert issue["evidence"]["proposed"] == {"vehicle": "pickup", "trips": 2, "transport_cost": 28800}
    assert [o["vehicle"] for o in issue["evidence"]["options"]] == ["pickup", "tricycle"]
    assert issue["suggested_fix"]["value"] == "pickup"


def test_no_suggestion_when_no_candidate_can_use_the_road(plan: Plan) -> None:
    plan.override("Site Alpha 1", "access", "no_road_footpath")
    assert suggestion_for(plan, "Site Alpha 1") is None
    assert suggestion_for(plan, "Site Beta 1") is not None


def test_the_smallest_saving_worth_it_is_a_figure_of_the_plan(plan: Plan) -> None:
    """By pickup: 2 trips x 2 x 10 km x 450 x 1.3 = 23,400. The other candidate, a tricycle: 2 trips,
    2 x 2 x 10 x 300 x 1.3 = 15,600. No trip saved, so only the saving counts: 23,400 - 15,600 = 7,800.
    """
    plan.override("Site Alpha 1", "transport_mode", "pickup")
    assert suggestion_for(plan, "Site Alpha 1") is None  # the figures of the tests: min_cost_saved 10,000
    plan.rate("min_cost_saved", 7800)  # the plan's figure wins; exactly the saving is enough
    issue = suggestion_for(plan, "Site Alpha 1")
    assert issue is not None
    assert issue["evidence"]["proposed"] == {"vehicle": "tricycle", "trips": 2, "transport_cost": 15600}
    plan.rate("min_cost_saved", 7801)
    assert suggestion_for(plan, "Site Alpha 1") is None


def option(vehicle: str, trips: float, cost: float | None, *, allowed: bool = True) -> VehicleOption:
    return VehicleOption(vehicle, trips, cost, allowed, None if allowed else "no", False)


@pytest.mark.parametrize(
    ("options_", "trips", "cost", "expected"),
    [
        ([option("tricycle", 2, 15600), option("pickup", 2, 23400)], 12, 46800, "tricycle"),
        ([option("tricycle", 2, 15600, allowed=False), option("pickup", 2, 23400)], 12, 46800, "pickup"),
        ([option("pickup", 3, 30000)], 4, 45000, "pickup"),  # 1 trip less, but 15,000 cheaper
        ([option("pickup", 3, 40000)], 4, 45000, None),  # 1 trip and 5,000: not worth it
        ([option("pickup", 1, 50000)], 12, 45000, None),  # fewer trips, but dearer
    ],
)
def test_better_vehicle_with_costs(
    options_: list[VehicleOption], trips: float, cost: float, expected: str | None
) -> None:
    best = better_vehicle(options_, trips, cost, min_trips_saved=5, min_cost_saved=10_000)
    assert (best.vehicle if best else None) == expected


# ---------------------------------------------------------------- plans made before L9
def test_a_plan_of_an_older_template_keeps_its_suggestion(
    client: TestClient, plan_id: str, session_factory: sessionmaker[Session]
) -> None:
    with session_factory() as db, db.begin():
        sync_templates(db, FIXTURES / "templates")
        old = db.scalars(select(CampaignTemplate).where(CampaignTemplate.version == 6)).one()
        sync_templates(db, get_settings().profiles_dir)
        row = db.get(Microplan, plan_id)
        assert row is not None
        row.campaign_template_id, row.master_data_id = old.id, None
    plan = Plan(client, plan_id).story()
    plan.build()
    issue = suggestion_for(plan, "Site Alpha 1")
    assert issue is not None
    assert issue["message"] == "Site Alpha 1: 24 bales by motorbike = 12 trips; tricycle needs 2."
    assert all(o["allowed"] and o["transport_cost"] is None for o in vehicles(plan, "Site Alpha 1").json())
    seen = tried(plan, change("vehicle.motorbike.bales_per_trip", 4))
    assert totals(seen["totals"])["trips"] == (22, 11)
    assert seen["currency"] is None


def test_a_preview_needs_no_reason(plan: Plan) -> None:
    site = plan.place("Site Alpha 1")["id"]
    url = f"{plan.url}/plan/locations/{site}/values/transport_mode/preview"
    response = plan.client.post(url, json={"value": "tricycle"}, headers=ME)
    assert response.status_code == 200, response.text
    move = f"{plan.url}/plan/locations/{plan.place('Dembe')['id']}/preview"
    body = {"served_by_id": plan.place("Site Beta 1")["id"]}
    assert plan.client.post(move, json=body, headers=ME).status_code == 200


def test_null_tries_and_applies_the_default(plan: Plan) -> None:
    beta = plan.place("HA Beta")["id"]
    plan.rate(MOTORBIKE_KM, 200)
    plan.rate(MOTORBIKE_KM, 300, area="HA Beta")
    # Back to 150 for the plan; HA Beta back to the plan's: 46,800 + 39,000
    changes = (change(MOTORBIKE_KM, None), change(MOTORBIKE_KM, None, beta))
    seen = tried(plan, *changes)
    assert totals(seen["totals"])["transport_cost"] == (62400 + 78000, 85800)
    response = apply(plan, *changes)
    assert response.status_code == 200, response.text
    assert totals(response.json()) == totals(seen["totals"])
    assert (MOTORBIKE_KM, "HA Beta") not in plan.rates()
    assert post_try(plan, change(MOTORBIKE_KM, None, beta)).status_code == 409
