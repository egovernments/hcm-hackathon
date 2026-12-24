"""Buildings nobody has, as questions for the user (Ch 10.9)."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.adapters.geo import OpenBuildingsFile
from app.core.config import get_settings
from tests.api import ME
from tests.plans import Json, Plan
from tests.roofs import Position, at, cluster, use_roofs
from tests.shapes import squares

KALGOA: Position = (10.10, 15.20)
DEMBE = at(KALGOA, east_km=8)
MOUROUM = at(KALGOA, north_km=12)
FIELD = at(KALGOA, east_km=4)  # 4 km from both


@pytest.fixture
def plan(client: TestClient, plan_id: str) -> Plan:
    plan = Plan(client, plan_id)
    rows: list[list[Any]] = [
        ["HA Alpha", "Site A", "Kalgoa 1", 900, *KALGOA],
        ["HA Alpha", "Site C", "Dembe", 600, *DEMBE],
        ["HA Beta", "Site B", "Mouroum", 1200, *MOUROUM],
    ]
    plan.villages(rows, more=["Latitude", "Longitude"])
    plan.build()
    return plan


def gaps(plan: Plan) -> list[Json]:
    """The open ones, the largest first."""
    found = [i for i in plan.issues("missed_settlement") if i["status"] == "open"]
    return sorted(found, key=lambda i: -i["evidence"]["buildings"])


def test_story(client: TestClient, plan_id: str, buildings: OpenBuildingsFile) -> None:
    """42 buildings between the villages and 6 single huts: one question."""
    plan = Plan(client, plan_id).story()
    plan.build()
    plan.golden()
    plan.shapes()
    plan.check_buildings()
    assert plan.colours()["gap"] == 48
    [gap] = gaps(plan)
    assert (gap["type"], gap["severity"]) == ("suggestion", "warning")
    assert gap["location_id"] == plan.place("HA Beta")["id"]
    evidence = gap["evidence"]
    assert (evidence["buildings"], evidence["estimated_people"], evidence["distance_km"]) == (42, 168, 3.2)
    assert evidence["nearest_village_id"] == plan.place("Mouroum")["id"]
    assert "3.2 km SW of Mouroum (HA Beta)" in gap["message"] and "New Settlement" in gap["message"]
    assert plan.issues("village_not_in_plan") == []  # the golden set asks about Tikem Sud already

    # Nobody has counted the people yet, so it can't just be accepted.
    refused = plan.decide(gap, "accepted")
    assert refused.status_code == 422 and "enter a population" in refused.json()["detail"]
    assert gaps(plan)[0]["status"] == "open"
    before = plan.finals("Site Beta 1", "population")
    assert plan.decide(gap, "edited", population=160, name="Ndaba").status_code == 200
    assert plan.finals("Site Beta 1", "population") == [before[0] + 160]
    village = plan.place("Ndaba")
    assert (village["latitude"], village["longitude"]) == (evidence["latitude"], evidence["longitude"])
    assert plan.colours()["gap"] == 6 and gaps(plan) == []


def test_which_groups(plan: Plan, client: TestClient) -> None:
    south = at(KALGOA, 6)
    use_roofs(
        client,
        cluster(KALGOA, 5),
        cluster(FIELD, 10),
        cluster(at(FIELD, 1), 9),  # one too few
        cluster(south, 6),
        cluster(at(south, 0.19), 6),  # 190 m further: still the same group
        cluster(at(south, 0.45), 11),  # 260 m further: another one
    )
    plan.check_buildings()
    assert [i["evidence"]["buildings"] for i in gaps(plan)] == [12, 11, 10]
    assert plan.colours()["gap"] == 42  # the nine are counted, only not asked about
    [field] = [i for i in gaps(plan) if i["evidence"]["buildings"] == 10]
    # One of the buildings, near the middle of the group.
    assert field["evidence"]["latitude"] == pytest.approx(FIELD[0], abs=1e-4)
    assert FIELD[1] < field["evidence"]["longitude"] < at(FIELD, 0, 0.3)[1]


@pytest.mark.parametrize(
    ("where", "words"),
    [((6, 0), "6.0 km N of"), ((-5, -5), "SW of"), ((0, -6), "W of"), ((3, 3), "NE of"), ((-6, 0.2), "S of")],
)
def test_direction(plan: Plan, client: TestClient, where: Position, words: str) -> None:
    use_roofs(client, cluster(at(KALGOA, *where), 12, step_km=0.001))
    plan.check_buildings()
    plan.shapes(squares(TST_A_V1=(*KALGOA, 1), TST_DIST=(*KALGOA, 40)))
    assert words + " Kalgoa 1" in gaps(plan)[0]["message"]


def test_a_rejected_group_stays_rejected(plan: Plan, client: TestClient) -> None:
    """Also when it looks a little different, and when the plan is built again."""
    use_roofs(client, cluster(FIELD, 12))
    plan.check_buildings()
    assert plan.decide(gaps(plan)[0], "rejected", "a market, nobody lives there").status_code == 200
    use_roofs(client, cluster(at(FIELD, 0.1), 20), cluster(KALGOA, 3))
    plan.check_buildings()
    assert gaps(plan) == [] and plan.colours()["gap"] == 20
    plan.reopen()
    plan.build()
    assert gaps(plan) == [] and len(plan.issues("missed_settlement")) == 1
    # Another place is another question.
    use_roofs(client, cluster(FIELD, 12), cluster(at(FIELD, 1.5), 12))
    plan.check_buildings()
    assert len(gaps(plan)) == 1 and len(plan.issues("missed_settlement")) == 2


def test_two_groups_near_one_old_question(plan: Plan, client: TestClient) -> None:
    use_roofs(client, cluster(FIELD, 12, step_km=0.001))
    plan.check_buildings()
    plan.decide(gaps(plan)[0], "rejected")
    use_roofs(client, cluster(FIELD, 30, step_km=0.001), cluster(at(FIELD, 0.4), 12, step_km=0.001))
    plan.check_buildings()
    assert [i["evidence"]["buildings"] for i in gaps(plan)] == [12]


def test_the_question_goes_with_the_gap(plan: Plan, client: TestClient) -> None:
    use_roofs(client, cluster(FIELD, 12))
    plan.check_buildings()
    assert len(gaps(plan)) == 1
    plan.add_village("New", "HA Alpha", "Site A", 50, latitude=FIELD[0], longitude=FIELD[1])
    [issue] = plan.issues("missed_settlement")
    assert (issue["status"], issue["decided_by"]) == ("accepted", "engine")
    assert plan.remove("New").status_code == 204
    assert len(gaps(plan)) == 1
    client.delete(f"{plan.url}/buildings", headers=ME)
    assert gaps(plan) == []


def test_the_health_area_around_it(plan: Plan, client: TestClient) -> None:
    """The outline of the health area says whose land it is, not the nearest village."""
    near_beta = at(MOUROUM, -4)
    use_roofs(client, cluster(near_beta, 12))
    plan.check_buildings()
    assert gaps(plan)[0]["suggested_fix"]["served_by_id"] == plan.place("Site B")["id"]
    villages = {"TST_A_V1": (*KALGOA, 1.0), "TST_B_V1": (*MOUROUM, 1.0)}
    plan.shapes(squares(**villages, TST_HA_A=(*KALGOA, 20.0)))
    [gap] = gaps(plan)
    assert gap["location_id"] == plan.place("HA Alpha")["id"]
    assert gap["suggested_fix"]["served_by_id"] == plan.place("Site A")["id"]
    assert gap["suggested_fix"]["health_area_id"] == plan.place("HA Alpha")["id"]


def test_too_few_villages_on_the_map(client: TestClient, plan_id: str) -> None:
    """Then a building of nobody proves nothing, and nothing is called a gap."""
    plan = Plan(client, plan_id)
    rows: list[list[Any]] = [
        ["HA Alpha", "Site A", "Kalgoa 1", 600, *KALGOA],
        ["HA Alpha", "Site A", "Dembe", 400, None, None],
    ]
    plan.villages(rows, more=["Latitude", "Longitude"])
    plan.build()
    use_roofs(client, cluster(KALGOA, 5), cluster(FIELD, 12))
    plan.check_buildings()
    plan.shapes(squares(TST_A_V1=(*KALGOA, 1), TST_DIST=(*KALGOA, 40)))
    assert plan.colours() == {"site_unknown": 5, "owner_unknown": 12}
    assert gaps(plan) == []
    [issue] = plan.issues("too_few_villages_on_map")
    assert "60%" in issue["message"] and issue["severity"] == "info"
    plan.put("Dembe", latitude=DEMBE[0], longitude=DEMBE[1])
    assert plan.colours() == {"site_unknown": 5, "gap": 12} and len(gaps(plan)) == 1
    assert "too_few_villages_on_map" not in plan.open_issues()


def test_the_estimate(plan: Plan, client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "gap_min_buildings", 5)
    use_roofs(client, cluster(KALGOA, 100, step_km=0.01), cluster(FIELD, 7))
    plan.check_buildings()
    message = gaps(plan)[0]["message"]
    assert "About 28 people" in message and "in the villages of this plan it is 9.0" in message
    plan.rate("people_per_building", 9)
    assert gaps(plan)[0]["evidence"]["estimated_people"] == 63


def test_villages_only_an_outline_knows(plan: Plan, client: TestClient) -> None:
    kalgoa_2, elsewhere, small = at(KALGOA, -4), at(KALGOA, -8), at(KALGOA, -8, 8)
    use_roofs(client, cluster(KALGOA, 5), cluster(kalgoa_2, 15), cluster(elsewhere, 11), cluster(small, 9))
    plan.check_buildings()
    plan.shapes(
        squares(
            TST_A_V1=(*KALGOA, 2),
            TST_A_V2=(*kalgoa_2, 2),
            TST_B_V2=(*elsewhere, 2),
            TST_B_V3=(*small, 2),
            TST_DIST=(*KALGOA, 40),
        )
    )
    issues = {i["evidence"]["boundary_code"]: i for i in plan.issues("village_not_in_plan")}
    assert {code: i["location_id"] for code, i in issues.items()} == {
        "TST_HA_A": plan.place("HA Alpha")["id"],
        "TST_HA_B": plan.place("HA Beta")["id"],
    }
    assert "Kalgoa 2 (15 buildings)" in issues["TST_HA_A"]["message"]
    assert len(issues["TST_HA_B"]["evidence"]["villages"]) == 1  # nine buildings are too few to ask
    assert gaps(plan) == []


@pytest.mark.parametrize(
    ("outline", "registered", "starts"),
    [
        ({"TST_HA_B": (*MOUROUM, 4)}, None, "HA Beta: HCM has 1 village(s)"),
        (
            {},
            b"boundary_code,people,latitude,longitude" + b"\nTST_B_V2,5,," * 5,
            "HA Beta: HCM has 1 village(s)",
        ),  # another village there
        ({}, None, "HCM has 1 village(s)"),  # nobody tells its name, and a code says nothing to a planner
    ],
)
def test_a_health_area_that_is_not_in_the_plan_is_called_by_its_name(
    client: TestClient,
    plan_id: str,
    outline: dict[str, tuple[float, float, float]],
    registered: bytes | None,
    starts: str,
) -> None:
    plan = Plan(client, plan_id)
    plan.villages([["HA Alpha", "Site A", "Kalgoa 1", 1040, *KALGOA]], more=["Latitude", "Longitude"])
    plan.build()
    if registered:
        plan.golden(registered)
    use_roofs(client, cluster(KALGOA, 5), cluster(MOUROUM, 15))
    plan.check_buildings()
    plan.shapes(squares(TST_A_V1=(*KALGOA, 1), TST_B_V1=(*MOUROUM, 1), **outline))
    [issue] = plan.issues("village_not_in_plan")
    assert issue["evidence"]["boundary_code"] == "TST_HA_B"
    assert issue["message"].startswith(starts)
