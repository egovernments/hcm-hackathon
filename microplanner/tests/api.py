"""Small helpers to drive the API in tests."""

from __future__ import annotations

from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.models import CampaignTemplate, Microplan, MicroplanStatus
from app.adapters.hcm.boundary import StaticBoundarySource
from app.domain.actor import Actor
from app.services.microplans.commands import create_microplan

ME = {"X-User-Id": "u_91c2"}


def create_plan(db: Session, boundaries: StaticBoundarySource, tenant_id: str) -> str:
    template = db.scalars(select(CampaignTemplate).where(CampaignTemplate.is_active)).one()
    plan = create_microplan(
        db,
        name="LLIN 2026 – Test District",
        campaign_template_id=template.id,
        boundary_code="TST_DIST",
        tenant_id=tenant_id,
        actor=Actor.user("u_91c2"),
        boundaries=boundaries,
    )
    db.commit()
    return plan.id


def set_status(session_factory: sessionmaker[Session], plan_id: str, status: MicroplanStatus) -> None:
    with session_factory() as db:
        db.get_one(Microplan, plan_id).status = status
        db.commit()


def post_file(client: TestClient, plan_id: str, name: str, data: bytes, **form: str) -> Any:
    return client.post(f"/microplans/{plan_id}/files", files={"file": (name, data)}, data=form, headers=ME)


def upload(client: TestClient, plan_id: str, name: str, data: bytes, **form: str) -> dict[str, Any]:
    response = post_file(client, plan_id, name, data, **form)
    assert response.status_code == 201, response.text
    body: dict[str, Any] = response.json()
    return body


def issues(client: TestClient, plan_id: str) -> dict[str, dict[str, Any]]:
    """By rule; for tests where each rule has one issue at most."""
    return {i["rule"]: i for i in client.get(f"/microplans/{plan_id}/issues").json()}


def change_log(client: TestClient, plan_id: str) -> list[dict[str, Any]]:
    log: list[dict[str, Any]] = client.get(f"/microplans/{plan_id}/change-log").json()
    return log
