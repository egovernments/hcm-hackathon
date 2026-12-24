"""The area type of a village from its density of buildings, or WorldPop (Ch 9.10, L9 phase B)."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.adapters.geo import RasterGrid, Roof
from app.domain.master_data import load_master_data
from app.services.planning.area_types import AREA_CLASS, ASSUMED, DIFFERS, classify
from tests.api import ME
from tests.plans import Json, Plan
from tests.roofs import Position, at, use_roofs
from tests.shapes import squares
from tests.workbooks import Rows

KALGOA_1: Position = (10.10, 15.20)
KALGOA_2 = at(KALGOA_1, east_km=6)
MOUROUM = at(KALGOA_1, north_km=12)
SIDE_KM = 0.2  # of the outlines: 0.04 km²
MORE = ["Latitude", "Longitude", "Area Type"]
ROWS: Rows = [
    ["HA Alpha", "Site A", "Kalgoa 1", 900, *KALGOA_1, "Rural"],
    ["HA Alpha", "Site A", "Kalgoa 2", 900, *KALGOA_2, "Rural"],
    ["HA Beta", "Site B", "Mouroum", 1200, *MOUROUM, None],
    ["HA Beta", "Site B", "Tikem Nord", 450, None, None, None],  # nobody knows where it is
]
AREA_TYPE = "residence_type"


def block(place: Position, per_side: int, step_km: float = 0.02) -> list[Roof]:
    """``per_side``² roofs in a square around the place."""
    middle = (per_side - 1) / 2
    return [
        Roof(*at(place, (row - middle) * step_km, (col - middle) * step_km), 40.0, 0.9)
        for row in range(per_side)
        for col in range(per_side)
    ]


def with_buildings(plan: Plan, client: TestClient) -> Plan:
    """Kalgoa 1: 64 roofs in 0.04 km² (about 1,600 per km²); Kalgoa 2: 9 (225); Mouroum: 5 within 2 km."""
    use_roofs(client, block(KALGOA_1, 8), block(KALGOA_2, 3), block(MOUROUM, 2) + block(at(MOUROUM, 1), 1))
    plan.shapes(squares(TST_A_V1=(*KALGOA_1, SIDE_KM), TST_A_V2=(*KALGOA_2, SIDE_KM)))
    plan.check_buildings()
    return plan


@pytest.fixture
def plan(client: TestClient, plan_id: str) -> Plan:
    plan = Plan(client, plan_id)
    plan.villages(ROWS, more=MORE)
    plan.build()
    return plan


def area_type(plan: Plan, village: str) -> Json:
    return plan.number(village, AREA_TYPE)


def open_issue(plan: Plan, rule: str) -> Json:
    [issue] = [i for i in plan.issues(rule) if i["status"] == "open"]
    return issue


def costs(plan: Plan, site: str) -> list[Any]:
    return plan.finals(site, "team_days", "teams", "days", "staff_cost")


# ---------------------------------------------------------------- the classes
@pytest.mark.parametrize(
    ("density", "kind"),
    [
        (0, "rural_sparse"),
        (149.9, "rural_sparse"),
        (150, "rural_dense"),
        (1499, "rural_dense"),
        (1500, "urban"),
    ],
)
def test_the_highest_class_whose_minimum_is_reached(density: float, kind: str) -> None:
    classes = load_master_data("standard_figures").tables[AREA_CLASS]
    assert classify(density, classes) == kind


# ---------------------------------------------------------------- without outside data
def test_without_buildings_the_file_or_the_default_counts(plan: Plan) -> None:
    assert area_type(plan, "Kalgoa 1")["final_value"] == "rural"
    tikem = area_type(plan, "Tikem Nord")
    assert (tikem["final_value"], tikem["chosen"], tikem["formula"]) == ("rural_dense", "computed", None)
    assert "template_default" in tikem["flags"]
    assert costs(plan, "Site A") == [5.14, 1, 6, 108_000]  # 2 x 180 households / 70 a day
    assert costs(plan, "Site B") == [4.72, 1, 5, 90_000]
    assert plan.issues(DIFFERS) == []

    # Some villages have a type: the others are a hole in the data, so a warning.
    issue = open_issue(plan, ASSUMED)
    assert (issue["type"], issue["severity"], issue["field"]) == ("problem", "warning", AREA_TYPE)
    assert issue["message"].startswith("2 village(s) have no area type that the plan knows, so rural dense")
    assert "Mouroum, Tikem Nord" in issue["message"]


def test_a_file_without_area_types_is_only_told(client: TestClient, plan_id: str) -> None:
    plan = Plan(client, plan_id)
    plan.villages([row[:4] for row in ROWS])
    plan.build()
    issue = open_issue(plan, ASSUMED)
    assert (issue["type"], issue["severity"], issue["evidence"]["village_count"]) == ("info", "info", 4)


# ---------------------------------------------------------------- from the buildings
def test_the_density_of_buildings_gives_the_area_type(plan: Plan, client: TestClient) -> None:
    with_buildings(plan, client)
    kalgoa = area_type(plan, "Kalgoa 1")
    assert (kalgoa["file_value"], kalgoa["computed_value"], kalgoa["final_value"]) == (
        "rural",
        "urban",
        "urban",
    )
    # 64 roofs in 0.04 km² of a square on the map, a little less on the earth.
    assert kalgoa["formula"] == "density 1,610 buildings/km² (Google Open Buildings 2023, in its outline)"
    assert "template_default" not in kalgoa["flags"]
    assert area_type(plan, "Kalgoa 2")["final_value"] == "rural_dense"  # 225 per km²; "rural" in the file
    mouroum = area_type(plan, "Mouroum")
    assert mouroum["final_value"] == "rural_sparse"
    assert mouroum["formula"] == "density 0.4 buildings/km² (Google Open Buildings 2023, within 2 km)"
    # Nobody knows where Tikem Nord is: still the default, and the plan says so.
    assert "template_default" in area_type(plan, "Tikem Nord")["flags"]
    assert open_issue(plan, ASSUMED)["evidence"]["location_ids"] == [plan.place("Tikem Nord")["id"]]


def test_the_numbers_follow_the_area_type(plan: Plan, client: TestClient) -> None:
    with_buildings(plan, client)
    # Kalgoa 1 urban: 180 / 90 = 2.00, Kalgoa 2 rural dense: 180 / 70 = 2.57.
    assert costs(plan, "Site A") == [4.57, 1, 5, 90_000]
    # Mouroum rural sparse: 240 / 40 = 6.00, Tikem Nord rural dense: 90 / 70 = 1.29.
    assert costs(plan, "Site B") == [7.29, 1, 8, 144_000]
    recalculated = [e for e in plan.log() if e["command"] == "recalculate"][-1]
    assert "area type of 3 village(s)" in recalculated["reason"]


def test_a_new_build_finds_the_same(plan: Plan, client: TestClient) -> None:
    with_buildings(plan, client)
    plan.override("Mouroum", AREA_TYPE, "urban", "A market town now")
    plan.reopen()
    plan.build()
    assert area_type(plan, "Kalgoa 1")["final_value"] == "urban"
    mouroum = area_type(plan, "Mouroum")
    assert (mouroum["final_value"], mouroum["computed_value"]) == ("urban", "rural_sparse")  # the user's
    assert "stale_user_value" not in mouroum["flags"]  # what the user replaced has not changed
    assert costs(plan, "Site A") == [4.57, 1, 5, 90_000]


def test_without_buildings_again_the_file_counts_again(plan: Plan, client: TestClient) -> None:
    with_buildings(plan, client)
    assert plan.client.delete(f"{plan.url}/buildings", headers=ME).status_code == 200
    assert area_type(plan, "Kalgoa 1")["final_value"] == "rural"
    assert area_type(plan, "Mouroum")["formula"] is None
    assert costs(plan, "Site A") == [5.14, 1, 6, 108_000]


def test_a_village_put_on_the_map_gets_its_type(plan: Plan, client: TestClient) -> None:
    with_buildings(plan, client)
    plan.put("Tikem Nord", latitude=KALGOA_2[0], longitude=KALGOA_2[1])  # 9 roofs within 2 km
    tikem = area_type(plan, "Tikem Nord")
    assert (tikem["final_value"], tikem["formula"]) == (
        "rural_sparse",
        "density 0.7 buildings/km² (Google Open Buildings 2023, within 2 km)",
    )
    assert [i for i in plan.issues(ASSUMED) if i["status"] == "open"] == []


def test_a_camp_in_the_file_stays_a_camp(client: TestClient, plan_id: str) -> None:
    plan = Plan(client, plan_id)
    rows = [[*ROWS[0][:6], "Refugee camp"], *ROWS[1:]]
    plan.villages(rows, more=MORE)
    plan.build()
    with_buildings(plan, client)
    kalgoa = area_type(plan, "Kalgoa 1")
    assert (kalgoa["final_value"], kalgoa["computed_value"]) == ("refugee_camp", None)
    assert plan.issues(DIFFERS) == []


# ---------------------------------------------------------------- the user decides
def test_the_users_type_wins(plan: Plan, client: TestClient) -> None:
    with_buildings(plan, client)
    plan.override("Kalgoa 1", AREA_TYPE, "rural_dense", "We know it")
    kalgoa = area_type(plan, "Kalgoa 1")
    assert (kalgoa["final_value"], kalgoa["computed_value"]) == ("rural_dense", "urban")
    assert costs(plan, "Site A")[0] == 5.14
    assert plan.issues(DIFFERS)[0]["status"] != "open"  # nothing left to ask
    plan.check_buildings()
    assert area_type(plan, "Kalgoa 1")["final_value"] == "rural_dense"


def test_file_and_buildings_disagree(plan: Plan, client: TestClient) -> None:
    with_buildings(plan, client)
    issue = open_issue(plan, DIFFERS)
    assert (issue["type"], issue["severity"]) == ("problem", "warning")
    # Kalgoa 2 is "rural" in the file, which is rural dense: no question.
    assert issue["message"] == (
        "1 village(s) have another area type in the file than their density shows: Kalgoa 1: the file says "
        "rural, the buildings say urban (1,610 buildings/km²). The density's type is used. Accept to keep "
        "it, reject to use the file's."
    )
    assert issue["evidence"]["villages"][0]["file"] == "rural"


def test_accepting_keeps_the_density(plan: Plan, client: TestClient) -> None:
    with_buildings(plan, client)
    assert plan.decide(open_issue(plan, DIFFERS), "accepted").status_code == 200
    kalgoa = area_type(plan, "Kalgoa 1")
    assert (kalgoa["final_value"], kalgoa["chosen"]) == ("urban", "computed")
    assert costs(plan, "Site A") == [4.57, 1, 5, 90_000]
    assert [i["status"] for i in plan.issues(DIFFERS)] == ["accepted"]


def test_rejecting_keeps_the_file_and_undo_takes_it_back(plan: Plan, client: TestClient) -> None:
    with_buildings(plan, client)
    issue = open_issue(plan, DIFFERS)
    preview = plan.preview(issue, "rejected")
    assert preview.status_code == 200, preview.text

    assert plan.decide(issue, "rejected", note="The file is newer").status_code == 200
    kalgoa = area_type(plan, "Kalgoa 1")
    assert (kalgoa["final_value"], kalgoa["chosen"], kalgoa["computed_value"]) == ("rural", "file", "urban")
    assert costs(plan, "Site A") == [5.14, 1, 6, 108_000]
    chosen = [e for e in plan.log() if e["command"] == "choose_value"][-1]
    assert (chosen["before"], chosen["after"], chosen["reason"]) == ("urban", "rural", "The file is newer")
    plan.check_buildings()  # the next look at the buildings does not bring it back
    assert area_type(plan, "Kalgoa 1")["final_value"] == "rural"
    assert [i["status"] for i in plan.issues(DIFFERS)] == ["rejected"]

    assert plan.undo(issue).status_code == 200
    assert area_type(plan, "Kalgoa 1")["final_value"] == "urban"
    assert costs(plan, "Site A") == [4.57, 1, 5, 90_000]
    assert open_issue(plan, DIFFERS)["id"] == issue["id"]


# ---------------------------------------------------------------- WorldPop, without buildings
def test_worldpop_when_there_are_no_buildings(client: TestClient, plan_id: str, worldpop: RasterGrid) -> None:
    plan = Plan(client, plan_id)
    plan.villages(ROWS, more=MORE)
    plan.build()
    kalgoa = area_type(plan, "Kalgoa 1")
    # The invented grid has 70 people per km² around Kalgoa 1: about 18 buildings of 4 people.
    assert (kalgoa["file_value"], kalgoa["final_value"]) == ("rural", "rural_sparse")
    assert kalgoa["formula"] == (
        "density 18 buildings/km² (70 people/km² ÷ 4 per building; WorldPop 2025, within 2 km)"
    )
    assert (
        "Kalgoa 1: the file says rural, WorldPop says rural sparse (18 buildings/km²)"
        in (open_issue(plan, DIFFERS)["message"])
    )
    # The grid has nobody around Mouroum, and nobody knows where Tikem Nord is: both only assumed.
    assert open_issue(plan, ASSUMED)["evidence"]["village_count"] == 2
    # Not at hand when outlines are loaded: what WorldPop said stays.
    plan.shapes(squares(TST_B_V2=(*MOUROUM, 1)))
    assert area_type(plan, "Kalgoa 1")["formula"] == kalgoa["formula"]


def test_the_first_plan_is_the_one_the_user_saw(client: TestClient, plan_id: str) -> None:
    """The area types come right after the build, so they belong to the first plan."""
    use_roofs(client, block(KALGOA_1, 8), block(KALGOA_2, 3), block(MOUROUM, 2))
    plan = Plan(client, plan_id)
    plan.villages(ROWS, more=MORE)
    seen = plan.build()
    totals = {t["field"]: t["value"] for t in seen["totals"]}
    built = next(row for row in plan.log() if row["command"] == "create_plan_from_ingest")
    assert built["payload"]["totals"] != totals  # the area types changed the work
    assert seen["first"]["totals"] == totals
    assert plan.number("Kalgoa 1", AREA_TYPE)["final_value"] != "rural"

    plan.override("Site A", "transport_mode", "pickup")
    plan.reopen()
    assert plan.build()["first"]["totals"] == totals
