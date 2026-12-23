"""Proposing a mapping: who is asked what, once, and what is stored (docs/database.md, Ch 4 and 5)."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Connection, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.models import ColumnMapping, Microplan, ValueMapping
from app.adapters.llm.fake import FakeLLM
from app.core.config import get_settings
from tests.ai_answers import STORY_COLUMNS, STORY_VALUES, register
from tests.api import ME, change_log, upload
from tests.screen import VILLAGES, Screen, map_messy
from tests.workbooks import Rows, xlsx


def test_the_engine_is_named_when_the_ai_is_off(screen: Screen, client: TestClient, plan_id: str) -> None:
    map_messy(screen, client, plan_id)
    assert {e["actor_id"] for e in change_log(client, plan_id) if "map" in e["command"]} == {"engine"}


def test_claude_sees_headers_and_categories_only(
    screen: Screen, client: TestClient, plan_id: str, fake_llm: FakeLLM
) -> None:
    register(fake_llm, STORY_COLUMNS, STORY_VALUES)
    map_messy(screen, client, plan_id)
    assert [schema for schema, _ in fake_llm.calls] == ["ColumnAnswers", "ValueAnswers"]
    sent = " ".join(prompt for _, prompt in fake_llm.calls)
    for secret in ("Kalgoa", "HA Alpha", "Site Alpha", "831", "Test Person"):
        assert secret not in sent


def test_no_transaction_is_open_while_claude_thinks(
    screen: Screen,
    client: TestClient,
    plan_id: str,
    fake_llm: FakeLLM,
    session_factory: sessionmaker[Session],
) -> None:
    """In tests a transaction is a savepoint on the one shared connection."""
    register(fake_llm, STORY_COLUMNS, STORY_VALUES)
    connection: Connection = session_factory.kw["bind"]
    answers, open_during_call = dict(fake_llm._handlers), []
    for schema, answer in answers.items():

        def watched(prompt: str, answer: Any = answer) -> Any:
            open_during_call.append(connection.in_nested_transaction())
            return answer(prompt)

        fake_llm.register(schema, watched)
    map_messy(screen, client, plan_id)
    assert open_during_call == [False, False]


@pytest.mark.parametrize("schema", ["ColumnAnswers", "ValueAnswers"])
def test_two_people_mapping_at_once_get_one_proposal(
    screen: Screen, client: TestClient, plan_id: str, fake_llm: FakeLLM, schema: str
) -> None:
    """The second request runs completely while the first one waits for Claude."""
    register(fake_llm, STORY_COLUMNS, STORY_VALUES)
    answer = fake_llm._handlers[schema]

    def interrupted(prompt: str) -> Any:
        fake_llm.register(schema, answer)
        client.post(f"/microplans/{plan_id}/mapping", headers=ME)
        return answer(prompt)

    fake_llm.register(schema, interrupted)
    map_messy(screen, client, plan_id)
    assert sorted(v["raw_value"] for v in screen.body["values"]) == sorted(STORY_VALUES)
    commands = [entry["command"] for entry in change_log(client, plan_id)]
    assert (commands.count("map_column"), commands.count("map_value")) == (1, 1)


def test_mapping_again_changes_nothing(screen: Screen, client: TestClient, plan_id: str) -> None:
    before = map_messy(screen, client, plan_id).body
    log = len(change_log(client, plan_id))
    assert screen.propose().body == before
    assert len(change_log(client, plan_id)) == log


def test_an_unreachable_ai_is_asked_only_once(screen: Screen, client: TestClient, plan_id: str) -> None:
    """Otherwise every sheet would wait for its own timeout."""
    llm: FakeLLM = client.app.state.llm  # type: ignore[attr-defined]
    settings = get_settings()
    tabs: dict[str, Rows] = {f"S{i}": [VILLAGES[0], [f"HA {i}", f"V{i}", 1, "Boat"]] for i in range(12)}
    upload(client, plan_id, "many.xlsx", xlsx(tabs))
    screen.propose()
    assert 1 <= len(llm.calls) <= settings.llm_parallel_calls
    assert {s["status"] for s in screen.body["sheets"]} == {"pending"}


def test_database_refuses_contradictions(
    screen: Screen, client: TestClient, plan_id: str, db: Session
) -> None:
    map_messy(screen, client, plan_id)
    sheet_id = screen.sheet("messy_microplan")["id"]

    def column(letter: str) -> ColumnMapping:
        return db.get_one(ColumnMapping, f"{sheet_id}:{letter}")

    def refused(constraint: str) -> None:
        with pytest.raises(IntegrityError, match=constraint):
            db.flush()
        db.rollback()

    column("A").field = "site"
    refused("one_column_per_field")
    column("A").method = "user"  # type: ignore[assignment]
    refused("user_is_known")
    column("A").confirmed_by = "u_91c2"
    refused("confirmed_by_and_at")


def test_deleting_a_plan_deletes_its_mapping(
    screen: Screen, client: TestClient, plan_id: str, db: Session
) -> None:
    map_messy(screen, client, plan_id)
    db.delete(db.get_one(Microplan, plan_id))
    db.flush()
    for table in (ColumnMapping, ValueMapping):
        assert db.scalar(select(func.count()).select_from(table)) == 0
