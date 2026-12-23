"""Raise, list and decide issues (docs/database.md, Ch 11).

* :func:`raise_issue` is what every check calls. Same ``dedupe_key`` = same finding:
  - new key -> a new open issue
  - key of an **open** issue -> that issue is refreshed (the numbers behind it may have changed)
  - key of an issue the **user** decided -> nothing changes, so a rejected issue never comes back
  - key of an issue the engine closed itself (:func:`sync_issues`) -> open again: the problem is back
* :func:`decide_issue` records the user's decision and logs it. Issues in :data:`SOLVED_BY_DOING` can't be
  decided; they close when the work they ask for is done.

Not yet in L0: running ``suggested_fix`` on Accept, and the Edit button (it needs the user's own value).
Both arrive in L5, once the commands they run (``set_override``, ``set_assumption``...) exist.
"""

from __future__ import annotations

from collections.abc import Collection, Mapping
from dataclasses import dataclass
from dataclasses import field as dataclass_field
from datetime import UTC, datetime
from typing import Any, Literal

from sqlalchemy import case, func, or_, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from app.adapters.db.models import Issue, IssueSeverity, IssueStatus, IssueType
from app.core.errors import ConflictError, NotFoundError
from app.domain.actor import Actor, ActorType
from app.services.history.change_log import record
from app.utils.ids import row_id

BOUNDARY_UNMATCHED = "boundary_unmatched"
# One issue for many open points: waving it away would also hide the points that come later.
SOLVED_BY_DOING = {BOUNDARY_UNMATCHED: "decide each of its places"}


@dataclass(frozen=True)
class NewIssue:
    type: IssueType
    severity: IssueSeverity
    rule: str
    message: str
    dedupe_key: str
    location_id: str | None = None
    field: str | None = None
    evidence: dict[str, Any] = dataclass_field(default_factory=dict)
    suggested_fix: dict[str, Any] | None = None


_REFRESHED_ON_RERUN = (
    "type",
    "severity",
    "rule",
    "message",
    "location_id",
    "field",
    "evidence",
    "suggested_fix",
)


def raise_issue(session: Session, microplan_id: str, new: NewIssue) -> Issue:
    values = {
        "id": row_id("iss"),
        "microplan_id": microplan_id,
        "status": IssueStatus.OPEN.value,
        "type": new.type.value,
        "severity": new.severity.value,
        "rule": new.rule,
        "message": new.message,
        "dedupe_key": new.dedupe_key,
        "location_id": new.location_id,
        "field": new.field,
        "evidence": new.evidence,
        "suggested_fix": new.suggested_fix,
    }
    insert = pg_insert(Issue).values(**values)
    not_decided = {"status": IssueStatus.OPEN.value, "decision_note": None, "decided_by": None}
    stmt = insert.on_conflict_do_update(
        constraint="uq_issue_microplan_id_dedupe_key",
        set_={col: insert.excluded[col] for col in _REFRESHED_ON_RERUN} | not_decided | {"decided_at": None},
        # What the user decided is left alone.
        where=or_(Issue.status == IssueStatus.OPEN.value, Issue.decided_by == Actor.system().id),
    )
    session.execute(stmt)
    issue = find_issue(session, microplan_id, new.dedupe_key)
    assert issue is not None
    return issue


def sync_issues(
    session: Session,
    microplan_id: str,
    found: list[NewIssue],
    *,
    rules: Collection[str],
    about: Mapping[str, str] | None = None,
    note: str = "The problem is gone",
) -> None:
    """Make the open issues of these rules match what a check found just now.

    Raises what was found and closes the rest. With ``about``: only issues with this in their
    evidence, e.g. ``{"file_sheet_id": ...}`` for one sheet.
    """
    for new in found:
        raise_issue(session, microplan_id, new)
    stmt = select(Issue.id).where(
        Issue.microplan_id == microplan_id,
        Issue.rule.in_(rules),
        Issue.status == IssueStatus.OPEN.value,
        Issue.dedupe_key.not_in([new.dedupe_key for new in found]),
    )
    if about is not None:
        stmt = stmt.where(Issue.evidence.contains(about))
    for issue_id in session.scalars(stmt).all():
        decide_issue(session, microplan_id, issue_id, "accepted", Actor.system(), note=note)


def find_issue(session: Session, microplan_id: str, dedupe_key: str) -> Issue | None:
    """The issue for one finding, as it is in the database now."""
    stmt = select(Issue).where(Issue.microplan_id == microplan_id, Issue.dedupe_key == dedupe_key)
    return session.scalar(stmt, execution_options={"populate_existing": True})


def list_issues(session: Session, microplan_id: str) -> list[Issue]:
    """Open first, then blocking -> warning -> info, then oldest first (Ch 11.9)."""
    severity_rank = case(
        {IssueSeverity.BLOCKING.value: 0, IssueSeverity.WARNING.value: 1}, value=Issue.severity, else_=2
    )
    stmt = (
        select(Issue)
        .where(Issue.microplan_id == microplan_id)
        .order_by((Issue.status != IssueStatus.OPEN.value), severity_rank, Issue.created_at, Issue.id)
    )
    return list(session.scalars(stmt))


def open_blocking_count(session: Session, microplan_id: str) -> int:
    stmt = select(func.count()).where(
        Issue.microplan_id == microplan_id,
        Issue.status == IssueStatus.OPEN.value,
        Issue.severity == IssueSeverity.BLOCKING.value,
    )
    return int(session.scalar(stmt) or 0)


def decide_issue(
    session: Session,
    microplan_id: str,
    issue_id: str,
    decision: Literal["accepted", "rejected"],
    actor: Actor,
    *,
    note: str | None = None,
) -> Issue:
    issue = session.get(Issue, issue_id, with_for_update=True)
    if issue is None or issue.microplan_id != microplan_id:
        raise NotFoundError(f"issue {issue_id!r} not found in microplan {microplan_id!r}")
    if issue.status is not IssueStatus.OPEN:
        raise ConflictError(f"issue {issue_id} was already decided ({issue.status.value})")
    if issue.rule in SOLVED_BY_DOING and actor.type is ActorType.USER:
        raise ConflictError(f"this issue closes by itself: {SOLVED_BY_DOING[issue.rule]}")
    before = issue.status
    issue.status = IssueStatus(decision)
    issue.decision_note = note
    issue.decided_by = actor.id
    issue.decided_at = datetime.now(UTC)
    session.flush()
    record(
        session,
        microplan_id,
        actor,
        "decide_issue",
        target_table="issue",
        target_id=issue.id,
        field="status",
        before=before.value,
        after=issue.status.value,
        issue_id=issue.id,
        reason=note,
    )
    return issue
