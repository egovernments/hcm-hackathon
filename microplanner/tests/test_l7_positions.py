"""Where sites and villages are: said by the user, kept when the plan is built again (Ch 7.4 and 7.6)."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.models import MicroplanStatus
from tests.api import set_status
from tests.plans import Json, Plan
from tests.workbooks import Rows

PIN: Json = {"latitude": 10.12, "longitude": 15.21}
ROWS: Rows = [
    ["HA Alpha", "Site A", "Kalgoa 1", 900, 10.1, 15.2],
    ["HA Alpha", "Site A", "Dembe", 600, None, None],
    ["HA Beta", "Site B", "Mouroum", 1200, None, None],
]


@pytest.fixture
def plan(client: TestClient, plan_id: str) -> Plan:
    plan = Plan(client, plan_id)
    plan.file = plan.villages(ROWS, more=["Latitude", "Longitude"])  # type: ignore[attr-defined]
    plan.build()
    return plan


def rebuild(plan: Plan, rows: Rows) -> None:
    plan.villages(rows, more=["Latitude", "Longitude"], replaces_file_id=plan.file)  # type: ignore[attr-defined]
    plan.build()


def where(place: Json) -> tuple[Any, ...]:
    return tuple(place[k] for k in ("latitude", "longitude", "point_source"))


def test_a_site_stands_in_a_village(plan: Plan) -> None:
    site = plan.put("Site A", village="Kalgoa 1")
    assert where(site) == (10.1, 15.2, "village")
    assert site["located_in_id"] == plan.place("Kalgoa 1")["id"]
    entry = plan.log()[-1]
    assert (entry["command"], entry["target_id"], entry["reason"]) == ("set_position", site["id"], "test")
    assert (entry["before"]["latitude"], entry["after"]["latitude"]) == (None, 10.1)

    plan.put("Kalgoa 1", latitude=10.3, longitude=15.4)
    assert where(plan.place("Site A")) == (10.3, 15.4, "village")  # it follows its village


def test_a_site_in_a_village_nobody_has_placed(plan: Plan) -> None:
    site = plan.put("Site A", village="Dembe")
    assert where(site) == (None, None, None) and site["located_in_id"]
    plan.put("Dembe", **PIN)
    assert where(plan.place("Site A")) == (10.12, 15.21, "village")


def test_a_pin_instead_of_the_village(plan: Plan) -> None:
    plan.put("Site A", village="Kalgoa 1")
    site = plan.put("Site A", **PIN)
    assert where(site) == (10.12, 15.21, "user") and site["located_in_id"] is None


def test_a_camp_can_stand_elsewhere(plan: Plan) -> None:
    assert plan.place("Site A")["is_temporary"] is False
    site = plan.put("Site A", is_temporary=True)
    assert site["is_temporary"] is True and where(site) == (None, None, None)
    assert plan.put("Site A", **PIN)["is_temporary"] is True


def test_a_new_site_with_its_position(plan: Plan) -> None:
    ids = {"located_in_id": plan.place("Kalgoa 1")["id"], "is_temporary": True}
    site = plan.add_site("Camp", "HA Alpha", **ids)
    assert where(site) == (10.1, 15.2, "village") and site["is_temporary"]
    assert plan.post_site("Camp 2", "HA Alpha", **ids, **PIN).status_code == 422  # one of the two
    assert "Camp 2" not in plan.names()


@pytest.mark.parametrize(
    ("name", "body", "status"),
    [
        ("Site A", {}, 422),
        ("Site A", {"latitude": 10.1}, 422),
        ("Site A", {"latitude": 0, "longitude": 0}, 422),
        ("Site A", {"located_in_id": "site"}, 422),
        ("Site A", {"located_in_id": "loc_nowhere"}, 404),
        ("Site A", {"located_in_id": "village", **PIN}, 422),
        ("Site A", {"reason": " ", **PIN}, 422),
        ("Dembe", {"located_in_id": "village"}, 422),
        ("Dembe", {"is_temporary": True}, 422),
        ("HA Alpha", PIN, 422),
    ],
)
def test_positions_that_are_refused(plan: Plan, name: str, body: Json, status: int) -> None:
    ids = {"site": plan.place("Site B")["id"], "village": plan.place("Kalgoa 1")["id"]}
    body = {k: ids.get(v, v) if isinstance(v, str) else v for k, v in body.items()}
    rows, before = len(plan.log()), plan.place(name)
    assert plan.patch_position(name, **body).status_code == status
    assert (len(plan.log()), plan.place(name)) == (rows, before)


def test_only_during_the_review(plan: Plan, session_factory: sessionmaker[Session]) -> None:
    set_status(session_factory, plan.plan_id, MicroplanStatus.FINAL)
    assert plan.patch_position("Site A", **PIN).status_code == 409


# ---------------------------------------------------------------- build again
def test_a_rebuild_keeps_the_positions(plan: Plan) -> None:
    plan.put("Site A", village="Kalgoa 1", is_temporary=True)
    plan.put("Site B", **PIN)
    plan.put("Mouroum", latitude=9.5, longitude=15.25)
    plan.put("Kalgoa 1", latitude=10.3, longitude=15.4)  # the user knows better than the file
    before = {p["id"]: p for p in plan.places(limit=500)}
    plan.reopen()
    plan.build()
    assert {p["id"]: p for p in plan.places(limit=500)} == before


def test_the_village_of_a_site_leaves_the_files(plan: Plan) -> None:
    plan.put("Site A", village="Kalgoa 1")
    rebuild(plan, ROWS[1:])
    site = plan.place("Site A")
    assert where(site) == (10.1, 15.2, "user") and site["located_in_id"] is None


def test_a_pin_repairs_a_wrong_point_of_the_file(plan: Plan) -> None:
    rebuild(plan, [[*ROWS[0][:4], 100, 15.2], *ROWS[1:]])
    assert "point_unusable" in plan.open_issues()
    plan.put("Kalgoa 1", **PIN)
    plan.reopen()
    plan.build()
    assert where(plan.place("Kalgoa 1")) == (10.12, 15.21, "user")
    assert "point_unusable" not in plan.open_issues()


def test_an_added_village_goes_and_its_site_stays(plan: Plan) -> None:
    plan.add_village("Camp 4", "HA Alpha", "Site A", 100, **PIN)
    plan.put("Site B", village="Camp 4")
    assert plan.remove("Camp 4").status_code == 204
    site = plan.place("Site B")
    assert where(site) == (10.12, 15.21, "user") and site["located_in_id"] is None


def test_the_fix_of_an_issue_can_place_a_site(plan: Plan, session_factory: sessionmaker[Session]) -> None:
    fix = {
        "command": "set_position",
        "location_id": plan.place("Site A")["id"],
        "located_in_id": plan.place("Kalgoa 1")["id"],
    }
    plan.decide(plan.suggest(session_factory, "one", fix), "accepted")
    assert where(plan.place("Site A")) == (10.1, 15.2, "village")
    response = plan.decide(plan.suggest(session_factory, "two", fix), "edited", **PIN)
    assert response.status_code == 200, response.text
    assert where(plan.place("Site A")) == (10.12, 15.21, "user")


def test_only_sites_are_camps(plan: Plan, db: Session) -> None:
    with pytest.raises(IntegrityError, match="only_sites_are_temporary"):
        db.execute(text("UPDATE location SET is_temporary = true WHERE level = 'settlement'"))
