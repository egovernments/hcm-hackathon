"""See what a decision would change, and take it back afterwards (Ch 11.5, 12.6)."""

from __future__ import annotations

from collections.abc import Callable

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.models import MicroplanStatus
from tests.api import ME, set_status
from tests.plans import Json, Plan

Sessions = sessionmaker[Session]


@pytest.fixture
def plan(client: TestClient, plan_id: str) -> Plan:
    """The story, built. Site Beta 1 stands in Mouroum; Kalgoa 1 has a number of the user."""
    built = Plan(client, plan_id).story()
    built.build()
    built.put("Mouroum", latitude=9.2, longitude=15.4)
    built.put("Site Beta 1", village="Mouroum")
    built.override("Kalgoa 1", "population", 950, "Counted in March")
    return built


def everything(plan: Plan) -> Json:
    """All a user can see of the plan's places, numbers and rates."""
    one = plan.client.get
    ids = sorted(p["id"] for p in plan.places(limit=500))
    places = [one(f"{plan.url}/plan/locations/{id_}").json() for id_ in ids]
    return {"places": places, "rates": plan.rates()}


def fixes(plan: Plan) -> dict[str, Json]:
    alpha, dembe = plan.place("HA Alpha")["id"], plan.place("Dembe")["id"]
    site_a, site_b = plan.place("Site Alpha 1")["id"], plan.place("Site Beta 1")["id"]
    kalgoa = plan.place("Kalgoa 1")["id"]
    return {
        "a number that had one of the user": {
            "command": "set_override", "location_id": kalgoa, "field": "population", "value": 1040,
        },
        "a number of the file": {
            "command": "set_override", "location_id": dembe, "field": "population", "value": 2000,
        },
        "a calculated number": {
            "command": "set_override", "location_id": site_a, "field": "trips", "value": 2,
        },
        "a rate of the plan": {"command": "set_assumption", "key": "people_per_household", "value": 4},
        "a rate of one health area": {
            "command": "set_assumption", "key": "people_per_household", "value": 4, "location_id": alpha,
        },
        "a new village": {
            "command": "add_settlement", "name": "Tikem Sud", "population": 470,
            "health_area_id": plan.place("HA Beta")["id"], "served_by_id": site_b,
        },
        "a move": {"command": "move_settlement", "location_id": dembe, "served_by_id": site_b},
        "a camp that takes villages": {
            "command": "add_site", "name": "Camp Dembe", "health_area_id": alpha,
            "is_temporary": True, "serves": [dembe, kalgoa],
        },
        "a site in a village that gets a pin": {
            "command": "set_position", "location_id": site_b, "latitude": 9.5, "longitude": 15.6,
        },
        "a site without a position": {
            "command": "set_position", "location_id": site_a, "latitude": 9.5, "longitude": 15.6,
        },
        "many positions": {
            "command": "set_positions",
            "positions": [
                {"location_id": plan.place("Mouroum")["id"], "latitude": 9.3, "longitude": 15.1},
                {"location_id": dembe, "latitude": 9.4, "longitude": 15.2},
            ],
        },
    }  # fmt: skip


CASES = [
    "a number that had one of the user",
    "a number of the file",
    "a calculated number",
    "a rate of the plan",
    "a rate of one health area",
    "a new village",
    "a move",
    "a camp that takes villages",
    "a site in a village that gets a pin",
    "a site without a position",
    "many positions",
]


def story(plan: Plan) -> list[Json]:
    return list(plan.client.get(f"{plan.url}/story").json())


def totals(plan: Plan) -> dict[str, float]:
    return {t["field"]: t["value"] for t in plan.client.get(f"{plan.url}/plan").json()["totals"]}


@pytest.mark.parametrize("case", CASES)
def test_preview_accept_and_undo(plan: Plan, session_factory: Sessions, case: str) -> None:
    issue = plan.suggest(session_factory, "test_rule", fixes(plan)[case])
    before, totals_before, log = everything(plan), totals(plan), plan.log()

    seen = plan.preview(issue).json()
    assert everything(plan) == before and plan.log() == log  # looking changes nothing
    assert plan.issues("test_rule")[0]["status"] == "open"

    assert plan.decide(issue, "accepted", "Agreed").status_code == 200
    assert everything(plan) != before
    assert {t["field"]: t["before"] for t in seen["totals"]} == totals_before
    assert {t["field"]: t["after"] for t in seen["totals"]} == totals(plan)
    entry = next(e for e in story(plan) if e["issue_id"] == issue["id"])
    assert (entry["decision"], entry["reason"], entry["can_undo"]) == ("accepted", "Agreed", True)
    assert [n | {"location_id": ""} for n in entry["numbers"]] == [
        n | {"location_id": ""} for n in seen["entry"]["numbers"]
    ]

    assert plan.undo(issue).json()["status"] == "open"
    assert everything(plan) == before and totals(plan) == totals_before
    assert issue["id"] not in {e["issue_id"] for e in story(plan)}
    assert len(plan.log()) > len(log)  # both stay in the history
    assert plan.decide(issue, "accepted").status_code == 200  # and it can be decided again


def test_the_plan_is_still_explained_after_an_undo(plan: Plan, session_factory: Sessions) -> None:
    """The final check asks who changed the people of each village."""
    for name in ("a number that had one of the user", "a new village"):
        issue = plan.suggest(session_factory, name.replace(" ", "_"), fixes(plan)[name])
        plan.decide(issue, "accepted")
        assert plan.undo(issue).status_code == 200
        plan.decide(issue, "rejected")
    assert plan.failed() == []


def test_what_the_story_says(plan: Plan, session_factory: Sessions) -> None:
    issue = plan.suggest(session_factory, "test_rule", fixes(plan)["a move"])
    plan.decide(issue, "accepted")
    move, by_hand = story(plan)[0], story(plan)[1]
    assert (move["rule"], move["question"]) == ("test_rule", "About test_rule")
    action = move["actions"][0]
    assert (action["command"], action["place"], action["before"], action["after"]) == (
        "move_settlement", "Dembe", "Site Alpha 1", "Site Beta 1",
    )  # fmt: skip
    bales = {n["place"]: (n["before"], n["after"]) for n in move["numbers"] if n["field"] == "bales"}
    assert (
        set(bales) == {"Site Alpha 1", "Site Beta 1"} and bales["Site Alpha 1"][0] > bales["Site Alpha 1"][1]
    )
    assert (by_hand["issue_id"], by_hand["reason"], by_hand["can_undo"]) == (None, "Counted in March", False)
    assert (by_hand["actions"][0]["before"], by_hand["actions"][0]["after"]) == (900, 950)

    other = plan.suggest(session_factory, "another_rule", None)
    plan.decide(other, "rejected", "Not true")
    rejected = story(plan)[0]
    assert (rejected["decision"], rejected["actions"], rejected["can_undo"]) == ("rejected", [], True)
    assert plan.undo(other).json()["status"] == "open"


def test_preview_with_own_values(plan: Plan, session_factory: Sessions) -> None:
    issue = plan.suggest(session_factory, "test_rule", fixes(plan)["a new village"])
    people = totals(plan)["population"]
    seen = plan.preview(issue, "edited", population=500).json()
    assert next(t["after"] for t in seen["totals"] if t["field"] == "population") == people + 500
    assert plan.preview(issue, "edited", value=1).status_code == 422
    assert plan.preview(issue, "accepted", population=5).status_code == 422
    assert plan.issues("test_rule")[0]["status"] == "open"


def test_not_after_it_was_changed_again(plan: Plan, session_factory: Sessions) -> None:
    cases: dict[str, Callable[[], object]] = {
        "a number of the file": lambda: plan.override("Dembe", "population", 2100),
        "a rate of the plan": lambda: plan.rate("people_per_household", 6),
        "a move": lambda: plan.move("Dembe", "Site Alpha 1"),
        "a site without a position": lambda: plan.put("Site Alpha 1", latitude=9.6, longitude=15.7),
        "a new village": lambda: plan.remove("Tikem Sud"),
    }
    all_fixes = fixes(plan)
    for case, change in cases.items():
        issue = plan.suggest(session_factory, case.replace(" ", "_"), all_fixes[case])
        assert plan.decide(issue, "accepted").status_code == 200
        change()
        after = everything(plan)
        refused = plan.undo(issue)
        assert refused.status_code == 409 and "changed again" in refused.text, case
        assert everything(plan) == after
        assert plan.issues(issue["rule"])[0]["status"] == "accepted"


def test_what_cannot_be_undone(plan: Plan, session_factory: Sessions, client: TestClient) -> None:
    issue = plan.suggest(session_factory, "test_rule", fixes(plan)["a calculated number"])
    assert plan.undo(issue).status_code == 409  # not decided
    assert client.post(f"{plan.url}/issues/iss_nowhere/undo", headers=ME).status_code == 404
    plan.decide(issue, "accepted")
    set_status(session_factory, plan.plan_id, MicroplanStatus.FINAL)
    assert plan.undo(issue).status_code == 409
    assert plan.preview(issue).status_code == 409


def test_a_decision_from_before_there_was_an_undo(plan: Plan, session_factory: Sessions) -> None:
    issue = plan.suggest(session_factory, "test_rule", fixes(plan)["a calculated number"])
    plan.decide(issue, "accepted")
    with session_factory() as db:
        db.execute(text("ALTER TABLE change_log DISABLE TRIGGER USER"))
        db.execute(text("UPDATE change_log SET payload = payload - 'was'"))
        db.execute(text("ALTER TABLE change_log ENABLE TRIGGER USER"))
        db.commit()
    assert story(plan)[0]["can_undo"] is False
    assert plan.undo(issue).status_code == 409


def test_the_first_plan_is_remembered(plan: Plan) -> None:
    """As the files gave it, also after changes and another build."""
    first = plan.client.get(f"{plan.url}/plan").json()["first"]
    assert first["places"]["settlement"] == 6
    assert first["totals"]["population"] == totals(plan)["population"] - 50
    plan.reopen()
    assert plan.build()["first"] == first
