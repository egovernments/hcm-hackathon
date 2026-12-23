"""Ask the field team about an issue, and list what is still to check on the ground (Ch 11.10).

"With the team" is a mark next to the decision, not a decision: an issue can wait for the team while it is
open, or while the plan goes on with a number for now. Every new answer of the user takes the mark away.
"""

from __future__ import annotations

from collections.abc import Collection

from sqlalchemy.orm import Session

from app.adapters.db.models import Issue, IssueStatus, MicroplanStatus
from app.core.errors import ConflictError
from app.domain.actor import Actor
from app.services.issues.commands import get_issue, list_issues, mark_asked, take_mark_away
from app.services.issues.guide import Step, step_of
from app.services.microplans.commands import lock_microplan


def ask_team(session: Session, microplan_id: str, issue_ids: Collection[str], actor: Actor) -> int:
    """All or nothing. Returns how many were not with the team yet."""
    _lock(session, microplan_id)
    issues = [get_issue(session, microplan_id, id_, lock=True) for id_ in dict.fromkeys(issue_ids)]
    if any(i.decided_by == Actor.system().id for i in issues):
        raise ConflictError("one of these issues closed by itself: there is nothing left to ask")
    new = [issue for issue in issues if issue.asked_team_at is None]
    for issue in new:
        mark_asked(session, issue, actor)
    return len(new)


def team_is_done(
    session: Session, microplan_id: str, issue_id: str, actor: Actor, *, note: str | None = None
) -> Issue:
    """The team answered, or it need not check this any more. What was decided stays as it is."""
    _lock(session, microplan_id)
    issue = get_issue(session, microplan_id, issue_id, lock=True)
    if issue.asked_team_at is None:
        raise ConflictError(f"issue {issue_id} is not with the team")
    take_mark_away(session, issue, actor, note=note)
    return issue


def still_to_check(session: Session, microplan_id: str) -> list[Issue]:
    """The open suggestions, and everything the team was asked about."""
    return [
        issue
        for issue in list_issues(session, microplan_id)
        if issue.asked_team_at is not None
        or (issue.status is IssueStatus.OPEN and step_of(issue.rule) is Step.SUGGESTION)
    ]


def _lock(session: Session, microplan_id: str) -> None:
    if lock_microplan(session, microplan_id).status is MicroplanStatus.FINAL:
        raise ConflictError("the plan is final; reopen the review to change what the team checks")
