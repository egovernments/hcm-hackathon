"""Add, move and remove places, and keep them when the plan is built again (Ch 7.6, 7.7 and 11.5)."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.models import MicroplanStatus
from tests.api import set_status
from tests.plans import Plan
from tests.workbooks import Rows

NUMBERS = ("population", "households", "nets", "bales", "teams", "days", "trips")


@pytest.fixture
def plan(client: TestClient, plan_id: str) -> Plan:
    """The story, built."""
    built = Plan(client, plan_id).story()
    built.build()
    return built


# ---------------------------------------------------------------- add a village
def test_the_village_the_file_missed(plan: Plan) -> None:
    """Ch 13.2, run 2: Tikem Sud, 470 people, served by Site Beta 1."""
    alpha = plan.place("Site Alpha 1")
    village = plan.add_village("  Tikem  Sud ", "HA Beta", "Site Beta 1", 470, boundary_code="TST_B_V3")
    assert (village["name"], village["boundary_code"], village["added_by"]) == (
        "Tikem Sud", "TST_B_V3", "u_91c2",
    )  # fmt: skip
    assert (village["parent_name"], village["site_name"]) == ("HA Beta", "Site Beta 1")
    population = village["numbers"]["population"]
    assert (population["chosen"], population["file_value"], population["user_reason"]) == (
        "user",
        None,
        "test",
    )
    assert plan.finals("Tikem Sud", "population", "households", "nets") == [470, 94, 235]
    assert plan.finals("Site Beta 1", *NUMBERS) == [2420, 484, 1210, 25, 1, 7, 13]
    assert plan.place("Site Alpha 1") == alpha

    mine, engine = plan.log()[-2:]
    assert (mine["command"], mine["target_table"], mine["target_id"], mine["field"]) == (
        "add_settlement", "location", village["id"], "population",
    )  # fmt: skip
    assert (mine["before"], mine["after"], mine["reason"]) == (None, 470, "test")
    assert engine["payload"]["after_seq"] == mine["seq"]
    assert {"location": village["id"], "field": "nets", "before": None, "after": 235} in engine["payload"][
        "changed"
    ]


def test_a_village_hcm_does_not_have(plan: Plan) -> None:
    village = plan.add_village("Camp 4", "HA Beta", "Site Alpha 1", 100, latitude=9.5, longitude=15.25)
    assert (village["boundary_code"], village["latitude"], village["longitude"], village["point_source"]) == (
        None, 9.5, 15.25, "user",
    )  # fmt: skip
    assert village["site_name"] == "Site Alpha 1"  # a site of another health area may serve it


@pytest.mark.parametrize(
    ("change", "status"),
    [
        ({"name": "tikem-NORD"}, 409),  # a rebuild could not tell them apart
        ({"name": " - "}, 422),
        ({"population": -1}, 422),
        ({"population": "470"}, 422),
        ({"population": None}, 422),
        ({"reason": "  "}, 422),
        ({"health_area_id": "site"}, 422),
        ({"served_by_id": "area"}, 422),
        ({"served_by_id": "loc_nowhere"}, 404),
        ({"latitude": 9.5}, 422),
        ({"latitude": 0, "longitude": 0}, 422),
        ({"latitude": 91, "longitude": 15}, 422),
        ({"boundary_code": "TST_NOWHERE"}, 422),
        ({"boundary_code": "TST_HA_B"}, 422),  # not a village
        ({"boundary_code": "TST_A_V1"}, 422),  # in the other health area
        ({"boundary_code": "TST_B_V1"}, 409),  # Mouroum has it
        ({"surprise": 1}, 422),
    ],
)
def test_villages_that_are_refused(plan: Plan, change: dict[str, Any], status: int) -> None:
    ids = {"site": plan.place("Site Beta 1")["id"], "area": plan.place("HA Beta")["id"]}
    change = {k: ids.get(v, v) if isinstance(v, str) else v for k, v in change.items()}
    rows, places = len(plan.log()), plan.names()
    assert plan.post_village("Tikem Sud", "HA Beta", "Site Beta 1", 470, **change).status_code == status
    assert (len(plan.log()), plan.names()) == (rows, places)


# ---------------------------------------------------------------- sites
def test_a_new_site_gets_numbers_with_its_first_village(plan: Plan) -> None:
    site = plan.add_site("Site Alpha 2", "HA Alpha")
    assert site["added_by"] == "u_91c2"
    assert set(site["numbers"]) == {"transport_mode", "access", "depot_distance_km"}  # not a team for nobody
    [warning] = plan.issues("site_without_villages")
    assert "Site Alpha 2" in warning["message"]
    assert "calculation_failed" not in plan.open_issues()

    village = plan.move("Dembe", "Site Alpha 2", "Too far from Site Alpha 1")
    assert (village["site_name"], village["parent_name"], village["moved_by"]) == (
        "Site Alpha 2", "HA Alpha", "u_91c2",
    )  # fmt: skip
    assert plan.finals("Site Alpha 1", *NUMBERS) == [1731, 346, 866, 18, 1, 4, 9]  # urban: 3.84 team-days
    assert plan.finals("Site Alpha 2", *NUMBERS) == [600, 120, 300, 6, 1, 2, 3]
    assert "site_without_villages" not in plan.open_issues()
    entry = plan.log()[-3]  # then the numbers, and the closed warning
    assert (entry["command"], entry["field"], entry["reason"]) == (
        "move_settlement", "served_by_id", "Too far from Site Alpha 1",
    )  # fmt: skip
    assert (entry["payload"]["from_site"], entry["after"]) == ("Site Alpha 1", site["id"])


def test_a_site_that_lost_its_villages(plan: Plan) -> None:
    for village in ("Mouroum", "Tikem Nord", "New Settlement"):
        plan.move(village, "Site Alpha 1")
    assert set(plan.place("Site Beta 1")["numbers"]) == {"transport_mode", "access", "depot_distance_km"}
    assert "site_without_villages" in plan.open_issues()
    assert "calculation_failed" not in plan.open_issues()
    totals = {t["field"]: t["value"] for t in plan.client.get(f"{plan.url}/plan").json()["totals"]}
    assert (totals["population"], totals["teams"]) == (4281, 2)  # both at Site Alpha 1
    plan.move("Mouroum", "Site Beta 1")
    assert plan.finals("Site Beta 1", "population", "teams") == [1200, 1]


def test_moves_and_sites_that_are_refused(plan: Plan) -> None:
    rows = len(plan.log())
    assert plan.patch_site_of("Dembe", "Site Alpha 1").status_code == 409  # already there
    assert plan.patch_site_of("Dembe", "HA Beta").status_code == 422
    assert plan.patch_site_of("Site Alpha 1", "Site Beta 1").status_code == 422
    assert plan.patch_site_of("HA Alpha", "Site Beta 1").status_code == 422
    assert plan.patch_site_of("Dembe", "Site Beta 1", " ").status_code == 422
    assert plan.post_site("site alpha 1", "HA Alpha").status_code == 409
    assert plan.post_site("Site Alpha 3", "Site Alpha 1").status_code == 422
    assert len(plan.log()) == rows
    assert plan.post_site("Site Alpha 1", "HA Beta").status_code == 201  # another health area


def test_a_moved_village_needs_a_new_distance(plan: Plan) -> None:
    plan.move("Dembe", "Site Beta 1")
    [warning] = plan.issues("distance_to_old_site")
    assert "Dembe" in warning["message"] and warning["field"] == "distance_to_site_km"
    plan.override("Dembe", "distance_to_site_km", 12)
    assert "distance_to_old_site" not in plan.open_issues()


# ---------------------------------------------------------------- remove
def test_only_what_a_user_added_can_be_removed(plan: Plan) -> None:
    before = plan.place("Site Beta 1")["numbers"]
    plan.add_site("Site Beta 2", "HA Beta")
    plan.add_village("Tikem Sud", "HA Beta", "Site Beta 1", 470)
    plan.move("Tikem Sud", "Site Beta 2")
    assert plan.remove("Site Beta 2").status_code == 409  # serves Tikem Sud
    assert plan.remove("Mouroum").status_code == 409  # from the file
    assert plan.remove("HA Beta").status_code == 409
    assert plan.remove("Tikem Sud", reason=None).status_code == 422
    assert plan.remove("Tikem Sud", "Counted with Tikem Nord").status_code == 204
    removed = next(e for e in reversed(plan.log()) if e["command"] == "remove_place")
    assert (removed["before"], removed["reason"], removed["payload"]["population"]) == (
        "Tikem Sud", "Counted with Tikem Nord", 470,
    )  # fmt: skip
    assert plan.finals("Site Beta 2", "transport_mode") == ["motorbike"]
    assert plan.remove("Site Beta 2").status_code == 204
    assert not {"Tikem Sud", "Site Beta 2"} & set(plan.names())
    after = plan.place("Site Beta 1")["numbers"]
    assert {k: v["final_value"] for k, v in after.items()} == {k: v["final_value"] for k, v in before.items()}
    assert "site_without_villages" not in plan.open_issues()


def test_removing_a_village_recalculates_its_site(plan: Plan) -> None:
    plan.add_village("Tikem Sud", "HA Beta", "Site Beta 1", 470)
    assert plan.remove("Tikem Sud").status_code == 204
    assert plan.finals("Site Beta 1", *NUMBERS) == [1950, 390, 975, 20, 1, 6, 10]


@pytest.mark.parametrize("status", [MicroplanStatus.MAPPING_REVIEW, MicroplanStatus.FINAL])
def test_places_change_only_during_the_review(
    plan: Plan, session_factory: sessionmaker[Session], status: MicroplanStatus
) -> None:
    plan.add_site("Site Alpha 2", "HA Alpha")
    set_status(session_factory, plan.plan_id, status)
    assert plan.post_village("V", "HA Beta", "Site Beta 1", 1).status_code == 409
    assert plan.post_site("S", "HA Beta").status_code == 409
    assert plan.patch_site_of("Dembe", "Site Beta 1").status_code == 409
    assert plan.remove("Site Alpha 2").status_code == 409


# ---------------------------------------------------------------- build again
def test_a_rebuild_keeps_what_the_user_added_and_moved(plan: Plan) -> None:
    plan.add_site("Site Beta 2", "HA Beta", latitude=9.25, longitude=15.5)
    plan.add_village(
        "Tikem Sud", "HA Beta", "Site Beta 2", 470, boundary_code="TST_B_V3", latitude=9.5, longitude=15.25
    )
    plan.move("Dembe", "Site Beta 2")
    before = {p["id"]: p for p in plan.places(limit=500)}
    plan.reopen()
    plan.build()
    assert {p["id"]: p for p in plan.places(limit=500)} == before
    assert plan.finals("Site Beta 2", "population") == [1070]
    assert not {"user_changes_lost", "user_numbers_lost"} & plan.open_issues()


ROWS: Rows = [["HA Alpha", "Site A", "Kalgoa 1", 900], ["HA Beta", "Site B", "Mouroum", 1200]]


@pytest.fixture
def small(client: TestClient, plan_id: str) -> tuple[Plan, str]:
    """Two villages, and the id of their file."""
    plan = Plan(client, plan_id)
    file = plan.villages(ROWS)
    plan.build()
    return plan, file


def test_an_added_village_that_the_new_file_has(small: tuple[Plan, str]) -> None:
    """It is a village of the file from then on, once, and the user's number still counts."""
    plan, file = small
    by_name = plan.add_village("Dembe", "HA Alpha", "Site A", 610)
    by_code = plan.add_village("Tikem S.", "HA Beta", "Site B", 470, boundary_code="TST_B_V3")
    more: Rows = [["HA Alpha", "Site A", "Dembé", 600], ["HA Beta", "Site B", "Tikem Sud", 450]]
    plan.villages([*ROWS, *more], replaces_file_id=file)
    plan.build()
    assert plan.names(level="settlement") == ["Dembé", "Kalgoa 1", "Mouroum", "Tikem Sud"]
    for name, added, in_file, mine in (("Dembé", by_name, 600, 610), ("Tikem Sud", by_code, 450, 470)):
        place = plan.place(name)
        assert (place["id"], place["added_by"]) == (added["id"], None)
        population = place["numbers"]["population"]
        assert (population["file_value"], population["final_value"]) == (in_file, mine)
    assert plan.remove("Dembé").status_code == 409


def test_what_cannot_be_kept_is_reported(small: tuple[Plan, str]) -> None:
    plan, file = small
    plan.add_village("Tikem Sud", "HA Beta", "Site B", 470)
    plan.add_site("Site B2", "HA Beta")
    plan.move("Kalgoa 1", "Site B2")
    plan.villages([["HA Alpha", "Site A", "Kalgoa 1", 900]], replaces_file_id=file)
    plan.build()
    assert plan.names() == ["Test District", "HA Alpha", "Site A", "Kalgoa 1"]
    assert plan.place("Kalgoa 1")["moved_by"] is None
    [warning] = plan.issues("user_changes_lost")
    assert warning["message"].startswith("3 place(s) you added or moved")
    for text in ("Tikem Sud (added in HA Beta)", "Site B2 (added in HA Beta)", "Kalgoa 1 (moved to Site B2)"):
        assert text in warning["message"]
    village = next(c for c in warning["evidence"]["changes"] if c["place"] == "Tikem Sud")
    assert village["values"] == {"population": 470}
    assert plan.issues("user_numbers_lost") == []


def test_a_move_the_new_file_agrees_with(small: tuple[Plan, str]) -> None:
    plan, file = small
    plan.move("Kalgoa 1", "Site B")
    site = plan.place("Site B")["id"]
    plan.add_site("Site C", "HA Alpha")
    plan.move("Mouroum", "Site C")
    plan.villages([ROWS[0], ["HA Alpha", "Site C", "Dembe", 600], ROWS[1]], replaces_file_id=file)
    plan.build()
    assert plan.place("Kalgoa 1")["served_by_id"] == site  # still the user's choice
    assert plan.place("Site C")["added_by"] is None
    assert plan.finals("Site C", "population") == [1800]
    assert plan.place("Site B")["numbers"].keys() >= {"population"}
    plan.reopen()
    plan.build()
    assert plan.place("Mouroum")["site_name"] == "Site C"
