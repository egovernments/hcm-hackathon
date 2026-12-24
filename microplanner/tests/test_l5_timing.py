"""How long a plan took, from its first file to the first final version."""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.models import ChangeLog
from app.domain.actor import ActorType
from tests.plans import Plan

NINE = datetime(2026, 1, 5, 9, 0, tzinfo=UTC)
Happen = Callable[..., None]


@pytest.fixture
def happen(session_factory: sessionmaker[Session], plan_id: str) -> Happen:
    """Something in the history of the plan, this many minutes after nine o'clock."""

    def add(command: str, minutes: float, after: str | None = None) -> None:
        with session_factory.begin() as db:
            db.add(
                ChangeLog(
                    microplan_id=plan_id,
                    seq=1000 + int(minutes),
                    at=NINE + timedelta(minutes=minutes),
                    actor_type=ActorType.USER,
                    actor_id="u_1",
                    command=command,
                    target_table="microplan",
                    after=after,
                )
            )

    return add


def timing(client: TestClient, plan_id: str) -> dict[str, Any]:
    response = client.get(f"/microplans/{plan_id}/timing")
    assert response.status_code == 200, response.text
    return dict(response.json())


def test_a_new_plan_has_no_time_yet(client: TestClient, plan_id: str) -> None:
    assert timing(client, plan_id) == {"started_at": None, "final_at": None, "minutes": None}


@pytest.mark.parametrize("start", ["receive_files", "set_collection"])
def test_from_the_first_file_to_the_first_final_version(
    client: TestClient, plan_id: str, happen: Happen, start: str
) -> None:
    happen(start, 0)
    happen("receive_files", 30)
    happen("change_status", 40, "issue_review")
    assert timing(client, plan_id)["minutes"] is None
    happen("change_status", 95, "final")
    happen("change_status", 200, "issue_review")
    happen("change_status", 300, "final")  # another version is another piece of work
    assert timing(client, plan_id)["minutes"] == 95


def test_the_real_commands_are_the_ones_it_looks_for(client: TestClient, plan_id: str) -> None:
    plan = Plan(client, plan_id).story()
    plan.build()
    assert timing(client, plan_id)["started_at"] is not None
    assert client.post(f"{plan.url}/finalise", headers={"X-User-Id": "u_1"}).status_code == 200
    assert timing(client, plan_id)["minutes"] == 0
