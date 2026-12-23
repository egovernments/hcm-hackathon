"""L0 over HTTP: what the first screen and the issue list call."""

from __future__ import annotations

from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.models import IssueSeverity, IssueType
from app.adapters.hcm.boundary import StaticBoundarySource
from app.domain.actor import Actor
from app.domain.profile import load_profile
from app.services.issues.commands import NewIssue, raise_issue
from app.services.microplans.commands import create_microplan

ME = {"X-User-Id": "u_91c2"}


def _template_id(client: TestClient) -> str:
    [template] = client.get("/campaign-templates").json()
    return str(template["id"])


def _create(client: TestClient, boundary: str = "TST_DIST", headers: dict[str, str] = ME) -> dict[str, Any]:
    body = {
        "name": "LLIN 2026 – Test District",
        "campaign_template_id": _template_id(client),
        "boundary_code": boundary,
    }
    response = client.post("/microplans", json=body, headers=headers)
    return {"status": response.status_code, "body": response.json()}


def test_dropdown_lists_active_templates(client: TestClient) -> None:
    templates = client.get("/campaign-templates").json()
    assert [(t["code"], t["version"], t["label"]) for t in templates] == [
        ("llin_mass_campaign", load_profile("llin_mass_campaign").version, "LLIN (bed net) mass distribution")
    ]


def test_create_read_and_list_microplan(client: TestClient) -> None:
    created = _create(client)
    assert created["status"] == 201
    plan = created["body"]
    assert plan["status"] == "draft"
    assert (plan["boundary_code"], plan["boundary_type"], plan["boundary_name"]) == (
        "TST_DIST",
        "District",
        "Test District",
    )
    assert client.get(f"/microplans/{plan['id']}").json()["name"] == "LLIN 2026 – Test District"
    assert [p["id"] for p in client.get("/microplans", headers=ME).json()] == [plan["id"]]
    assert client.get("/microplans", headers={"X-User-Id": "u_other"}).json() == []

    [entry] = client.get(f"/microplans/{plan['id']}/change-log").json()
    assert (entry["seq"], entry["command"], entry["actor_id"], entry["after"]) == (
        1,
        "create_microplan",
        "u_91c2",
        "draft",
    )


def test_create_needs_user_id_and_known_boundary(client: TestClient) -> None:
    assert _create(client, headers={})["status"] == 422
    unknown = _create(client, boundary="NOPE")
    assert unknown["status"] == 422
    assert "not found in HCM" in unknown["body"]["detail"]


def test_answer_comes_after_the_commit(client: TestClient, session_factory: sessionmaker[Session]) -> None:
    """201 means saved: when the commit fails, the caller must not be told that it worked."""

    def refuse(_: Session) -> None:
        raise RuntimeError("database went away")

    template_id = _template_id(client)
    body = {"name": "Not saved", "campaign_template_id": template_id, "boundary_code": "TST_DIST"}
    quiet = TestClient(client.app, raise_server_exceptions=False)  # no startup: the app is running
    event.listen(session_factory, "before_commit", refuse)
    try:
        assert quiet.post("/microplans", json=body, headers=ME).status_code == 500
    finally:
        event.remove(session_factory, "before_commit", refuse)
    assert client.get("/microplans", headers=ME).json() == []


def test_input_is_validated_at_the_boundary(client: TestClient) -> None:
    template_id = _template_id(client)
    too_long = {"name": "x" * 201, "campaign_template_id": template_id, "boundary_code": "TST_DIST"}
    assert client.post("/microplans", json=too_long, headers=ME).status_code == 422
    odd_code = {"name": "ok", "campaign_template_id": template_id, "boundary_code": "TST'; DROP"}
    assert client.post("/microplans", json=odd_code, headers=ME).status_code == 422
    unknown_field = {"name": "ok", "campaign_template_id": template_id, "boundary_code": "X", "extra": 1}
    assert client.post("/microplans", json=unknown_field, headers=ME).status_code == 422
    # D8: the user header must be an id token; a name or an e-mail address is refused.
    for not_an_id in ("Test Person", "someone@example.org"):
        refused = _create(client, headers={"X-User-Id": not_an_id})
        assert refused["status"] == 422
        assert not_an_id not in str(refused["body"])  # the error says what is wrong, not the value
        assert refused["body"]["detail"][0]["loc"] == ["header", "X-User-Id"]


def test_plan_of_another_tenant_is_hidden(
    client: TestClient, session_factory: sessionmaker[Session], boundaries: StaticBoundarySource
) -> None:
    template_id = _template_id(client)
    with session_factory() as db:
        other = create_microplan(
            db,
            name="Other tenant plan",
            campaign_template_id=template_id,
            boundary_code="TST_DIST",
            tenant_id="other_tenant",
            actor=Actor.user("u_other"),
            boundaries=boundaries,
        )
        db.commit()
        other_id = other.id
    assert client.get(f"/microplans/{other_id}").status_code == 404
    assert client.get(f"/microplans/{other_id}/change-log").status_code == 404


def test_unknown_plan_is_404(client: TestClient) -> None:
    assert client.get("/microplans/mp_missing").status_code == 404
    assert client.get("/microplans/mp_missing/change-log").status_code == 404
    assert client.get("/microplans/mp_missing/issues").status_code == 404


def test_issue_list_and_decision(client: TestClient, session_factory: sessionmaker[Session]) -> None:
    plan_id = _create(client)["body"]["id"]
    with session_factory() as db:  # the engine raises issues; the API only lists and decides them
        issue = raise_issue(
            db,
            plan_id,
            NewIssue(
                type=IssueType.SUGGESTION,
                severity=IssueSeverity.INFO,
                rule="transport_suggestion",
                message="24 bales by motorbike = 12 trips; tricycle needs 2",
                dedupe_key="transport_suggestion:loc_site_a1",
            ),
        )
        db.commit()
        issue_id = issue.id

    [listed] = client.get(f"/microplans/{plan_id}/issues").json()
    assert (listed["id"], listed["status"]) == (issue_id, "open")

    url = f"/microplans/{plan_id}/issues/{issue_id}/decision"
    decided = client.post(url, json={"decision": "accepted"}, headers=ME)
    assert decided.status_code == 200 and decided.json()["status"] == "accepted"
    assert client.post(url, json={"decision": "rejected"}, headers=ME).status_code == 409
    assert client.post(url, json={"decision": "edited"}, headers=ME).status_code == 422  # arrives in L5

    commands = [e["command"] for e in client.get(f"/microplans/{plan_id}/change-log").json()]
    assert commands == ["create_microplan", "decide_issue"]
