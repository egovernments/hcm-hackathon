"""Wrong or missing data in the files is found, explained and never silently used (Ch 10.7, 11.2)."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.adapters.geo import RasterGrid
from app.core.config import get_settings
from tests.plans import Json, Plan
from tests.shapes import squares
from tests.workbooks import Rows

A = "HA Alpha"
K1, K2, D = (10.10, 15.20), (10.12, 15.215), (10.08, 15.24)
GPS = ["Latitude", "Longitude"]
SWAPPED, FAR = "coordinates_swapped", "coordinates_far_away"


def registered(**villages: tuple[float, float] | None) -> bytes:
    """Ten people in each: a household at the position, or without one."""
    lines = ["boundary_code,latitude,longitude,people"]
    lines += [f"{code},{f'{at[0]},{at[1]}' if at else ','},10" for code, at in villages.items()]
    return "\n".join(lines).encode()


@pytest.fixture(autouse=True)
def one_household_is_enough(monkeypatch: pytest.MonkeyPatch) -> None:
    """Here one row of a file stands for a whole village."""
    monkeypatch.setattr(get_settings(), "min_households", 1)


@pytest.fixture
def plan(client: TestClient, plan_id: str) -> Plan:
    return Plan(client, plan_id)


def with_gps(plan: Plan, **at: tuple[float, float]) -> Plan:
    names = {"K1": "Kalgoa 1", "K2": "Kalgoa 2", "D": "Dembe"}
    rows: Rows = [[A, "Site A", names[key], 10, *point] for key, point in at.items()]
    plan.villages(rows, more=GPS)
    return plan


def open_one(plan: Plan, rule: str, field: str | None = None) -> Json | None:
    """``field``: of an issue about one field, e.g. which assumed default."""
    found = (i for i in plan.issues(rule) if i["status"] == "open" and field in (None, i["field"]))
    return next(found, None)


def at(plan: Plan, name: str) -> tuple[Any, ...]:
    place = plan.place(name)
    return place["latitude"], place["longitude"], place["point_source"]


# ---------------------------------------------------------------- coordinates
def test_swapped_coordinates_are_turned_around(plan: Plan) -> None:
    with_gps(plan, K1=K1, K2=(K2[1], K2[0]), D=D).golden(registered(TST_A_V1=K1, TST_A_V2=K2))
    plan.build()
    issue = open_one(plan, SWAPPED)
    assert issue is not None and open_one(plan, FAR) is None
    assert issue["message"] == (
        "1 village(s) have latitude and longitude in the wrong order: Kalgoa 2. The numbers of the file are "
        "not used. Accept to turn them around."
    )
    assert at(plan, "Kalgoa 2") == (*K2, "golden_set")  # until somebody decides
    assert at(plan, "Kalgoa 1") == (*K1, "file")
    assert plan.decide(issue, "accepted").status_code == 200
    assert at(plan, "Kalgoa 2") == (*K2, "user")
    plan.reopen()
    plan.build()
    assert open_one(plan, SWAPPED) is None and at(plan, "Kalgoa 2") == (*K2, "user")


def test_without_hcm_the_other_villages_say_where_the_plan_is(plan: Plan) -> None:
    with_gps(plan, K1=K1, K2=K2, D=(D[1], D[0] + 40)).build()  # longitude 50: nowhere near, either way
    assert open_one(plan, SWAPPED) is None
    issue = open_one(plan, FAR)
    assert issue is not None and "Dembe (3,829 km)" in issue["message"]
    assert at(plan, "Dembe") == (None, None, None)
    plan.put("Dembe", latitude=D[0], longitude=D[1])  # the user knows better
    assert open_one(plan, FAR) is None


def test_an_outline_also_says_where_a_village_is(plan: Plan) -> None:
    with_gps(plan, K1=(K1[0] + 1, K1[1]), K2=K2).shapes(squares(TST_A_V1=(*K1, 2)))
    plan.build()
    issue = open_one(plan, FAR)
    assert issue is not None and "Kalgoa 1 (111 km)" in issue["message"]


def test_a_reading_that_is_a_bit_off_stays(plan: Plan) -> None:
    with_gps(plan, K1=(K1[0] + 0.3, K1[1]), K2=K2).golden(registered(TST_A_V1=K1))
    plan.build()
    assert open_one(plan, FAR) is None and at(plan, "Kalgoa 1")[2] == "file"


@pytest.mark.parametrize("half", [(10.12, None), (None, 15.215)])
def test_half_a_position_is_no_position(plan: Plan, half: tuple[float | None, float | None]) -> None:
    """A latitude without a longitude: the village is planned, nothing is guessed, and the user is told."""
    rows: Rows = [[A, "Site A", "Kalgoa 1", 10, *K1], [A, "Site A", "Kalgoa 2", 20, *half]]
    plan.villages(rows, more=GPS)
    plan.build()
    issue = open_one(plan, "point_unusable")
    assert (
        issue is not None
        and "1 village(s) have coordinates that can't be right: Kalgoa 2" in issue["message"]
    )
    assert at(plan, "Kalgoa 2") == (None, None, None)
    assert plan.finals("Kalgoa 2", "population") == [20]


# ---------------------------------------------------------------- vehicles
def test_an_assumed_vehicle_is_said(plan: Plan) -> None:
    rows: Rows = [
        [A, "Site A", "Kalgoa 1", 100, "pickup"],
        [A, "Site B", "Kalgoa 2", 100, None],
        [A, "Site C", "Dembe", 100, "motorbike"],
    ]
    plan.villages(rows, more=["Transport"])
    plan.build()
    issue = open_one(plan, "default_value_used", "transport_mode")
    assert issue is not None and issue["severity"] == "warning"
    assert issue["message"] == (
        "1 site(s) have no transport mode that the plan knows, so motorbike is assumed: Site B. "
        "Set the right one for each."
    )
    plan.override("Site B", "transport_mode", "motorbike")  # yes, that is right
    assert open_one(plan, "default_value_used", "transport_mode") is None


def test_an_assumed_access_and_depot_distance_are_said(plan: Plan) -> None:
    """No file says them: so the costs are made with the template's defaults, and the user is told."""
    plan.villages([[A, "Site A", "Kalgoa 1", 100]])
    plan.build()
    access, distance = (
        open_one(plan, "default_value_used", "access"),
        open_one(plan, "default_value_used", "depot_distance_km"),
    )
    assert access is not None and "dirt_road is assumed" in access["message"]
    assert distance is not None and "10 is assumed" in distance["message"]
    plan.override("Site A", "depot_distance_km", 25)
    assert open_one(plan, "default_value_used", "depot_distance_km") is None
    # 2 bales by motorbike: 1 trip x 2 x 25 km x 150 a km x 1.3 on a dirt road
    assert plan.finals("Site A", "transport_cost") == [9750]


def test_no_vehicles_in_any_file_is_only_information(plan: Plan) -> None:
    plan.villages([[A, "Site A", "Kalgoa 1", 100]])
    plan.build()
    issue = open_one(plan, "default_value_used", "transport_mode")
    assert issue is not None and (issue["type"], issue["severity"]) == ("info", "info")


# ---------------------------------------------------------------- villages without people
def test_a_village_without_a_population_is_not_called_unknown(plan: Plan) -> None:
    rows: Rows = [[A, "Site A", "Kalgoa 1", 10, 3], [A, "Site A", "Kalgoa 2", None, 4]]
    plan.villages(rows, more=["Distance (km)"])
    left_out = open_one(plan, "village_without_population")
    assert left_out is not None and "1 village(s) have no population" in left_out["message"]
    assert left_out["evidence"]["villages"] == [{"name": "Kalgoa 2", "row": 3}]
    plan.golden(registered(TST_A_V1=K1, TST_A_V2=K2, TST_A_V3=D))
    plan.build()
    missing = {i["evidence"]["boundary_code"]: i for i in plan.issues("missing_from_file")}
    assert missing["TST_A_V2"]["message"] == (
        "Kalgoa 2 (HA Alpha): row 3 of the file has no population for it. 10 people registered in 2025. "
        "Accept to add it with this number, served by Site A."
    )
    assert missing["TST_A_V2"]["evidence"]["row_in_file"] == 3
    assert "but the plan does not have it" in missing["TST_A_V3"]["message"]
    assert plan.decide(missing["TST_A_V2"], "accepted").status_code == 200
    assert plan.finals("Kalgoa 2", "population") == [10]


# ---------------------------------------------------------------- what can't be compared
def test_villages_without_past_data(plan: Plan) -> None:
    rows: Rows = [[A, "Site A", name, 10] for name in ("Kalgoa 1", "Kalgoa 2", "Not in HCM")]
    plan.villages(rows)
    plan.golden(registered(TST_A_V1=None))
    plan.build()
    found = plan.client.get(f"{plan.url}/comparison/without-past-data").json()
    assert [(v["name"], v["health_area"], v["boundary_code"], v["population"]) for v in found] == [
        ("Kalgoa 2", A, "TST_A_V2", 10),
        ("Not in HCM", A, None, 10),
    ]


# ---------------------------------------------------------------- WorldPop inside outlines
def test_worldpop_stops_at_the_border(plan: Plan, worldpop: RasterGrid) -> None:
    """With the outline of the health area, the people just behind it are no longer counted."""
    with_gps(plan, K1=K1).build()
    [around] = [v for name, (v, _) in plan.gaps("worldpop").items() if name == A]
    plan.reopen()
    plan.shapes(squares(TST_HA_A=(*K1, 1)))
    plan.build()
    [inside] = [v for name, (v, _) in plan.gaps("worldpop").items() if name == A]
    assert 0 < inside < around
    [row] = [r for r in plan.comparison(source="worldpop") if r["boundary_name"] == A]
    assert "outline of the health area" in row["method"]
    plan.reopen()
    plan.shapes(squares(TST_HA_A=(*K1, 1), NEXT=(*K1, 3)))  # ours wins where both are
    plan.build()
    assert [v for name, (v, _) in plan.gaps("worldpop").items() if name == A] == [inside]


# ---------------------------------------------------------------- one answer for many
def test_decide_all(plan: Plan) -> None:
    rows: Rows = [
        [A, "Site A", "Kalgoa 1", 9000, "motorbike"],
        [A, "Site B", "Kalgoa 2", 9000, "motorbike"],
        [A, "Site C", "Dembe", 9000, "motorbike"],
    ]
    plan.villages(rows, more=["Transport"])
    plan.build()
    rule = "transport_suggestion"
    first = plan.issues(rule)[0]
    plan.decide(first, "rejected")
    assert plan.decide_all(rule, "accepted").json() == {"decided": 2}
    assert [i["status"] for i in plan.issues(rule)].count("accepted") == 2
    assert sorted(plan.finals(s, "transport_mode")[0] for s in ("Site A", "Site B", "Site C")) == [
        "motorbike",
        "tricycle",
        "tricycle",
    ]
    assert plan.decide_all(rule, "rejected").json() == {"decided": 0}
    assert plan.decide_all(rule, "edited").status_code == 422


# ---------------------------------------------------------------- a depot 0 km away (the KRIM test)
def test_a_site_zero_km_from_its_depot_is_asked_about(plan: Plan) -> None:
    """The file says 0 km: the transport would cost nothing. Often the real distance is on a total row."""
    plan.villages([[A, "Site A", "Kalgoa 1", 900, 0]], more=["Depot distance (km)"])
    plan.build()
    issue = open_one(plan, "depot_distance_zero")
    assert issue is not None and (issue["severity"], issue["field"]) == ("warning", "depot_distance_km")
    assert issue["message"].startswith(
        "The depot is 0 km from 1 site(s), so bringing their stock costs nothing: Site A."
    )
    assert issue["step"] == "decision"
    assert plan.finals("Site A", "transport_cost") == [0]

    plan.override("Site A", "depot_distance_km", 25)
    assert open_one(plan, "depot_distance_zero") is None
    # 900 people: 450 nets, 9 bales, 5 motorbike trips; 5 x 2 x 25 km x 150 a km x 1.3 on a dirt road
    assert plan.finals("Site A", "transport_cost") == [48750]


def test_zero_km_said_by_the_user_is_kept_without_asking(plan: Plan) -> None:
    plan.villages([[A, "Site A", "Kalgoa 1", 900, 0]], more=["Depot distance (km)"])
    plan.build()
    plan.override("Site A", "depot_distance_km", 0, "The stock is stored at the site")
    assert open_one(plan, "depot_distance_zero") is None
