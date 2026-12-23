"""Decisions at the desk and suggestions for the field team (Ch 11.10)."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.models import IssueSeverity, MicroplanStatus
from app.services.issues.commands import sync_issues
from app.services.issues.guide import ANYTHING_ELSE, SUGGESTIONS, Step, find_out, step_of
from tests.api import ME, set_status
from tests.plans import Json, Plan

Sessions = sessionmaker[Session]


@pytest.fixture
def plan(client: TestClient, plan_id: str) -> Plan:
    built = Plan(client, plan_id).story()
    built.build()
    return built


@pytest.fixture
def camp(plan: Plan, session_factory: Sessions) -> Json:
    """The engine suggests a camp in Dembe."""
    fix = {
        "command": "add_site",
        "name": "Camp Dembe",
        "health_area_id": plan.place("HA Alpha")["id"],
        "is_temporary": True,
        "serves": [plan.place("Dembe")["id"]],
    }
    return plan.suggest(session_factory, "add_booth", fix, IssueSeverity.INFO)


@pytest.fixture
def people(plan: Plan, session_factory: Sessions) -> Json:
    """A question of a rule no check looks at, so that only the user answers it."""
    fix = {
        "command": "set_override",
        "location_id": plan.place("Kalgoa 1")["id"],
        "field": "population",
        "value": 1040,
    }
    return plan.suggest(session_factory, "some_rule", fix)


def one(plan: Plan, issue: Json) -> Json:
    [found] = [i for i in plan.issues(issue["rule"]) if i["id"] == issue["id"]]
    return dict(found)


# ---------------------------------------------------------------- which step
def test_every_rule_belongs_to_one_step(plan: Plan, camp: Json, people: Json) -> None:
    assert {step_of(rule) for rule in SUGGESTIONS} == {Step.SUGGESTION}
    assert (camp["step"], people["step"]) == ("suggestion", "decision")
    assert camp["find_out"] == SUGGESTIONS["add_booth"]
    # A new rule is asked at the desk, with a question that always fits.
    assert people["find_out"] == ANYTHING_ELSE != find_out("source_gap_golden")


# ---------------------------------------------------------------- ask, answer
def test_use_a_number_for_now_and_ask(plan: Plan, people: Json) -> None:
    url = f"{plan.url}/issues/{people['id']}/decision"
    body = {"decision": "accepted", "ask_team": True}
    answered = plan.client.post(url, json=body, headers=ME).json()
    assert (answered["status"], answered["asked_team_by"]) == ("accepted", ME["X-User-Id"])
    assert plan.finals("Kalgoa 1", "population") == [1040]  # the plan goes on with it
    [asked] = [row for row in plan.log() if row["command"] == "ask_team"]
    assert (asked["issue_id"], asked["before"], asked["after"]) == (people["id"], False, True)

    done = plan.team_is_done(people, note="Counted: it is right").json()
    assert (done["status"], done["asked_team_at"], done["asked_team_by"]) == ("accepted", None, None)
    last = plan.log()[-1]
    assert (last["command"], last["reason"]) == ("team_is_done", "Counted: it is right")
    assert plan.finals("Kalgoa 1", "population") == [1040]


def test_undo_also_takes_the_question_back(plan: Plan, people: Json) -> None:
    before = plan.finals("Kalgoa 1", "population")
    url = f"{plan.url}/issues/{people['id']}/decision"
    plan.client.post(url, json={"decision": "accepted", "ask_team": True}, headers=ME)
    [entry] = [e for e in plan.client.get(f"{plan.url}/story").json() if e["issue_id"] == people["id"]]
    assert entry["can_undo"] and [a["command"] for a in entry["actions"]] == ["set_override"]
    undone = plan.undo(people).json()
    assert (undone["status"], undone["asked_team_at"]) == ("open", None)
    assert plan.finals("Kalgoa 1", "population") == before


def test_ask_about_open_ones(plan: Plan, camp: Json, people: Json) -> None:
    assert plan.ask_team(camp, people, camp).json() == {"asked": 2}  # the same one twice counts once
    assert plan.ask_team(camp).json() == {"asked": 0}
    assert one(plan, camp)["status"] == "open" and one(plan, camp)["asked_team_at"]
    # The answer of the team is a normal decision; then nobody has to look any more.
    answered = plan.decide(camp, "accepted").json()
    assert (answered["status"], answered["asked_team_at"]) == ("accepted", None)


def test_a_preview_asks_nobody(plan: Plan, people: Json) -> None:
    assert plan.preview(people).status_code == 200
    assert one(plan, people)["asked_team_at"] is None


def test_refused(plan: Plan, camp: Json, people: Json, session_factory: Sessions) -> None:
    assert plan.team_is_done(camp).status_code == 409  # nobody was asked
    assert (
        plan.client.post(f"{plan.url}/issues/ask-team", json={"issue_ids": []}, headers=ME).status_code == 422
    )
    # All or nothing.
    assert plan.ask_team(camp, {"id": "iss_none"}).status_code == 404
    assert one(plan, camp)["asked_team_at"] is None
    set_status(session_factory, plan.plan_id, MicroplanStatus.FINAL)
    assert plan.ask_team(camp).status_code == 409
    assert plan.team_is_done(camp).status_code == 409


def test_nothing_left_to_ask(plan: Plan, camp: Json, session_factory: Sessions) -> None:
    """When the problem is gone, the engine takes it off the list of the team."""
    plan.ask_team(camp)
    with session_factory() as db:
        sync_issues(db, plan.plan_id, [], rules=["add_booth"])
        db.commit()
    assert (one(plan, camp)["status"], one(plan, camp)["asked_team_at"]) == ("accepted", None)
    assert plan.ask_team(camp).status_code == 409


def test_who_and_when_belong_together(plan: Plan, camp: Json, db: Session) -> None:
    with pytest.raises(IntegrityError, match="ck_issue_asked_team_who_and_when"):
        db.execute(text("UPDATE issue SET asked_team_by = 'u_1' WHERE id = :id"), {"id": camp["id"]})
