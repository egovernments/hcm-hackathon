"""The place a site had in an earlier campaign (docs/database.md, Ch 10.9)."""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.adapters.hcm.tables import Facility
from app.adapters.storage import LocalFileStore
from app.api.main import create_app
from app.core.config import get_settings
from app.services.planning.last_places import LAST_PLACE
from tests.api import create_plan
from tests.conftest import FIXTURES
from tests.plans import Json, Plan

# Site Alpha 1 has a position, of Site Beta 1 only the village is known.
HUBS = [
    Facility("F1", "SITE ALPHA-1", "Distribution Hub", "TST_HA_A", (10.105, 15.205), True),
    Facility("F2", "Site Beta 1", "Distribution Hub", "TST_B_V1", None, False),
    Facility("F3", "Old Warehouse", "Warehouse", "TST_HA_B", (10.2, 15.3), True),
]


class FakeHcm:
    """What HCM knows; a test changes it."""

    def __init__(self) -> None:
        self.hubs = list(HUBS)

    def households(self, codes: Any, *, limit: int) -> list[Any]:
        return []

    def outlines(self, codes: Any) -> dict[str, Any]:
        return {}

    def facilities(self, codes: Any) -> list[Facility]:
        return [f for f in self.hubs if f.boundary_code in codes]

    def staff(self, codes: Any) -> list[Any]:
        return []


@pytest.fixture
def hcm() -> FakeHcm:
    return FakeHcm()


@pytest.fixture
def plan(
    hcm: FakeHcm, session_factory: Any, boundaries: Any, file_store: LocalFileStore, fake_llm: Any
) -> Iterator[Plan]:
    """The story, before the build. The households say where the villages are."""
    app = create_app(session_factory, boundaries, file_store, fake_llm, hcm=hcm)
    with TestClient(app) as client:
        app.state.population_grid = app.state.roofs = None
        with session_factory() as db:
            plan_id = create_plan(db, boundaries, get_settings().hcm_tenant_id)
        built = Plan(client, plan_id).story()
        built.golden((FIXTURES / "golden_set.csv").read_bytes())
        yield built


def questions(plan: Plan, status: str = "open") -> dict[str, Json]:
    found = [i for i in plan.issues(LAST_PLACE) if i["status"] == status]
    return {i["evidence"]["facility_code"]: i for i in found}


def test_the_build_asks_for_each_site_hcm_knows(plan: Plan) -> None:
    plan.build()
    asked = questions(plan)
    assert {code: i["message"] for code, i in asked.items()} == {
        "F1": "Site Alpha 1: in an earlier campaign it was at this place. "
        "Accept to use the same place again, or choose another one.",
        "F2": "Site Beta 1: in an earlier campaign it was in Mouroum (approximate: only the village is "
        "known). Accept to use the same place again, or choose another one.",
    }
    assert (asked["F1"]["type"], asked["F1"]["severity"]) == ("suggestion", "info")
    assert [asked[f]["evidence"]["approximate"] for f in ("F1", "F2")] == [False, True]


def test_accept_uses_the_place(plan: Plan) -> None:
    plan.build()
    asked = questions(plan)
    for issue in asked.values():
        assert plan.decide(issue, "accepted").status_code == 200
    alpha, beta = plan.place("Site Alpha 1"), plan.place("Site Beta 1")
    assert (alpha["latitude"], alpha["longitude"], alpha["point_source"]) == (10.105, 15.205, "user")
    assert (beta["located_in_id"], beta["point_source"]) == (plan.place("Mouroum")["id"], "village")
    plan.reopen()
    plan.build()
    assert questions(plan) == {} and plan.place("Site Alpha 1")["latitude"] == 10.105


def test_choose_another_place(plan: Plan) -> None:
    plan.build()
    response = plan.decide(questions(plan)["F2"], "edited", latitude=10.25, longitude=15.35)
    assert response.status_code == 200, response.text
    beta = plan.place("Site Beta 1")
    assert (beta["latitude"], beta["longitude"], beta["located_in_id"]) == (10.25, 15.35, None)


def test_a_place_set_by_hand_answers_the_question(plan: Plan) -> None:
    plan.build()
    plan.put("Site Alpha 1", latitude=10.11, longitude=15.21)
    assert list(questions(plan)) == ["F2"]
    assert questions(plan, "accepted")["F1"]["decided_by"] == "engine"


def test_no_stays_no_until_hcm_says_something_else(plan: Plan, hcm: FakeHcm) -> None:
    plan.build()
    plan.decide(questions(plan)["F1"], "rejected")
    plan.reopen()
    plan.build()
    assert list(questions(plan)) == ["F2"]
    hcm.hubs[0] = Facility("F1", "Site Alpha 1", None, "TST_HA_A", (10.12, 15.22), True)
    plan.reopen()
    plan.build()
    assert set(questions(plan)) == {"F1", "F2"}


def test_accept_all_at_once(plan: Plan) -> None:
    plan.build()
    assert plan.decide_all(LAST_PLACE, "accepted").json() == {"decided": 2}
    assert questions(plan) == {} and plan.place("Site Beta 1")["located_in_id"]
    assert plan.decide_all(LAST_PLACE, "accepted").json() == {"decided": 0}
    plan.reopen()
    assert plan.decide_all(LAST_PLACE, "accepted").status_code == 409


@pytest.mark.parametrize(
    "facility",
    [
        Facility("F9", "Site Alpha 1", None, "TST_HA_B", (10.1, 15.2), True),  # of another health area
        Facility("F9", "Site Alpha 2", None, "TST_HA_A", (10.1, 15.2), True),
        Facility("F9", "Site Alpha 1", None, "TST_HA_A", None, True),  # neither position nor village
        Facility("F9", "Site Alpha 1", None, "TST_HA_A", (0, 0), True),
        Facility("F9", "Site Alpha 1", None, "TST_DIST", (10.1, 15.2), True),
    ],
)
def test_no_question_when_it_is_not_clear(plan: Plan, hcm: FakeHcm, facility: Facility) -> None:
    hcm.hubs = [facility]
    plan.build()
    assert questions(plan) == {}


def test_two_that_fit_equally_are_not_guessed(plan: Plan, hcm: FakeHcm) -> None:
    hcm.hubs = [Facility(f, "Site Alpha 1", None, "TST_HA_A", (10.1, 15.2), True) for f in ("F1", "F9")]
    plan.build()
    assert questions(plan) == {}


def test_the_list_to_choose_from(plan: Plan) -> None:
    places = plan.client.get(f"{plan.url}/plan/earlier-places").json()
    assert [p["code"] for p in places] == ["F1", "F2", "F3"]
    assert places[1] == {
        "code": "F2",
        "name": "Site Beta 1",
        "type": "Distribution Hub",
        "is_permanent": False,
        "health_area": "HA Beta",
        "boundary_code": "TST_B_V1",
        "village": "Mouroum",
        "latitude": None,
        "longitude": None,
    }


def test_without_hcm_there_is_nothing_to_choose(client: TestClient, plan_id: str) -> None:
    plan = Plan(client, plan_id).story()
    assert client.get(f"{plan.url}/plan/earlier-places").json() == []
