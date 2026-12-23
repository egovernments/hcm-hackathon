"""The user's decision about an issue; Accept also runs its suggested fix (docs/database.md, Ch 11.5)."""

from __future__ import annotations

from typing import Any, Literal

from sqlalchemy.orm import Session

from app.adapters.db.models import Issue
from app.core.errors import ConflictError
from app.domain.actor import Actor
from app.services.issues.commands import decide_issue
from app.services.microplans.commands import lock_microplan
from app.services.planning.commands import set_assumption, set_override


def decide_and_fix(
    session: Session,
    microplan_id: str,
    issue_id: str,
    decision: Literal["accepted", "rejected"],
    actor: Actor,
    *,
    note: str | None = None,
) -> Issue:
    """One transaction: an issue is never accepted while its fix failed."""
    lock_microplan(session, microplan_id)  # before the issue, like every other command
    issue = decide_issue(session, microplan_id, issue_id, decision, actor, note=note)
    if decision == "accepted" and issue.suggested_fix:
        _run(session, issue, issue.suggested_fix, actor, note or issue.message)
    return issue


def _run(session: Session, issue: Issue, fix: dict[str, Any], actor: Actor, reason: str) -> None:
    match fix:
        case {"command": "set_override", "location_id": location_id, "field": field, "value": value}:
            set_override(
                session,
                issue.microplan_id,
                actor,
                location_id=location_id,
                field=field,
                value=value,
                reason=reason,
                issue_id=issue.id,
            )
        case {"command": "set_assumption", "key": key, "value": value}:
            set_assumption(
                session, issue.microplan_id, actor, key=key, value=value, note=reason, issue_id=issue.id
            )
        case _:
            raise ConflictError("this tool can't run the suggested fix yet")
