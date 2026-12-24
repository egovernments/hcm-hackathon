"""Accept and Edit of an issue whose fix changes the places of the plan (Ch 11.5)."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.models import MicroplanStatus
from tests.api import set_status
from tests.plans import Plan


@pytest.fixture
def plan(client: TestClient, plan_id: str) -> Plan:
    """The story, built."""
    built = Plan(client, plan_id).story()
    built.build()
    return built


def _missing(plan: Plan, sessions: sessionmaker[Session], **more: Any) -> dict[str, Any]:
    fix = {
        "command": "add_settlement",
        "name": "Tikem Sud",
        "health_area_id": plan.place("HA Beta")["id"],
        "served_by_id": plan.place("Site Beta 1")["id"],
        "population": 470,
        "boundary_code": "TST_B_V3",
    }
    return plan.suggest(sessions, "missing_from_file", fix | more)


def test_accept_adds_the_village(plan: Plan, session_factory: sessionmaker[Session]) -> None:
    issue = _missing(plan, session_factory)
    assert plan.decide(issue, "accepted", "Yes, it exists").json()["status"] == "accepted"
    assert plan.place("Tikem Sud")["boundary_code"] == "TST_B_V3"
    added = next(e for e in plan.log() if e["command"] == "add_settlement")
    assert (added["issue_id"], added["reason"]) == (issue["id"], "Yes, it exists")


def test_edit_runs_the_fix_with_the_users_values(plan: Plan, session_factory: sessionmaker[Session]) -> None:
    issue = _missing(plan, session_factory)
    decided = plan.decide(issue, "edited", population=500, name="Tikem-Sud").json()
    assert (decided["status"], decided["suggested_fix"]["population"]) == ("edited", 470)
    assert plan.finals("Tikem-Sud", "population") == [500]

    gap = {
        "command": "set_override",
        "location_id": plan.place("Kalgoa 1")["id"],
        "field": "population",
        "value": 1040,
    }
    issue = plan.suggest(session_factory, "source_gap_golden", gap)
    assert plan.decide(issue, "edited", "In between", value=1000).status_code == 200
    number = plan.number("Kalgoa 1", "population")
    assert (number["final_value"], number["user_reason"]) == (1000, "In between")
    decision = next(e for e in reversed(plan.log()) if e["command"] == "decide_issue" and e["issue_id"])
    assert (decision["after"], decision["issue_id"]) == ("edited", issue["id"])


def test_edit_a_rate_a_move_and_a_site(plan: Plan, session_factory: sessionmaker[Session]) -> None:
    rate = {"command": "set_assumption", "key": "people_per_net", "value": 2.5}
    issue = plan.suggest(session_factory, "rate", rate)
    assert plan.decide(issue, "edited", value="2").status_code == 422
    assert plan.decide(issue, "edited", value=1.8).status_code == 200
    assert plan.rates()["people_per_net", None]["value"] == 1.8
    site = {"command": "add_site", "name": "Booth", "health_area_id": plan.place("HA Alpha")["id"]}
    issue = plan.suggest(session_factory, "add_booth", site | {"latitude": 9.5, "longitude": 15.5})
    assert plan.decide(issue, "edited", name="Site Dembe").status_code == 200
    move = {
        "command": "move_settlement",
        "location_id": plan.place("Dembe")["id"],
        "served_by_id": plan.place("Site Beta 1")["id"],
    }
    issue = plan.suggest(session_factory, "closer_site", move)
    assert plan.decide(issue, "edited", served_by_id=plan.place("Site Dembe")["id"]).status_code == 200
    assert plan.place("Dembe")["site_name"] == "Site Dembe"


def test_edits_that_are_refused(plan: Plan, session_factory: sessionmaker[Session]) -> None:
    village = _missing(plan, session_factory)
    nothing_to_run = plan.suggest(session_factory, "area_gap_worldpop", None)
    assert plan.decide(village, "edited").status_code == 422  # with what?
    assert plan.decide(village, "edited", value=5).status_code == 422
    assert plan.decide(village, "edited", population=-5).status_code == 422
    assert plan.decide(village, "edited", boundary_code="TST_B_V1").status_code == 422
    assert plan.decide(village, "accepted", population=500).status_code == 422
    assert plan.decide(nothing_to_run, "edited", value=5).status_code == 409
    assert {i["status"] for i in plan.issues("missing_from_file")} == {"open"}
    wrong_code = _missing(plan, session_factory, boundary_code="TST_A_V1")
    assert plan.decide(wrong_code, "accepted").status_code == 422
    assert "Tikem Sud" not in plan.names()


def test_a_number_that_is_missing_cannot_be_waved_away(
    plan: Plan, session_factory: sessionmaker[Session]
) -> None:
    issue = plan.suggest(session_factory, "calculation_failed", None)
    for decision in ("accepted", "rejected"):
        assert plan.decide(issue, decision).status_code == 409


def test_a_final_plan_takes_no_decisions(plan: Plan, session_factory: sessionmaker[Session]) -> None:
    set_status(session_factory, plan.plan_id, MicroplanStatus.FINAL)
    assert plan.decide(plan.issues("transport_suggestion")[0], "rejected").status_code == 409
