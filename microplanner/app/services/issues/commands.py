"""Raise, list and decide issues (docs/database.md, Ch 11).

* :func:`raise_issue` is what every check calls. Same ``dedupe_key`` = same finding:
  - new key -> a new open issue
  - key of an **open** issue -> that issue is refreshed (the numbers behind it may have changed)
  - key of an issue the **user** decided -> nothing changes, so a rejected issue never comes back
  - key of an issue the engine closed itself (:func:`sync_issues`) -> open again: the problem is back
* :func:`decide_issue` records the user's decision and logs it. Issues in :data:`SOLVED_BY_DOING` can't be
  decided; they close when the work they ask for is done. :func:`reopen_issue` takes a decision back.

The user's Accept and Edit also run the ``suggested_fix``: see ``planning/fixes.py``, which the API calls.
"""

from __future__ import annotations

from collections.abc import Collection, Mapping
from dataclasses import dataclass
from dataclasses import field as dataclass_field
from datetime import UTC, datetime
from typing import Any, Literal

from sqlalchemy import Text, any_, case, func, literal, or_, select, update
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from app.adapters.db.models import Issue, IssueSeverity, IssueStatus, IssueType
from app.core.errors import ConflictError, NotFoundError
from app.domain.actor import Actor, ActorType
from app.services.history.change_log import record, record_many
from app.utils.ids import row_id

BOUNDARY_UNMATCHED = "boundary_unmatched"
NOT_CALCULATED = "calculation_failed"
TOTALS_MISMATCH = "totals_mismatch"
DECIDE, REOPEN = "decide_issue", "undo_decision"  # commands in the history
ASK_TEAM, TEAM_DONE = "ask_team", "team_is_done"
# Waving these away would hide the places that come later, or let a plan with a gap become final.
SOLVED_BY_DOING = {
    BOUNDARY_UNMATCHED: "decide each of its places",
    NOT_CALCULATED: "set the missing value or rate",
    TOTALS_MISMATCH: "open the mapping again, build the plan and finalise it",
}


Decision = Literal["accepted", "edited", "rejected"]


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
    at: tuple[float, float] | None = None  # latitude, longitude: for the map


_REFRESHED_ON_RERUN = (
    "type",
    "severity",
    "rule",
    "message",
    "location_id",
    "field",
    "evidence",
    "suggested_fix",
    "map_point",
)


def raise_issue(session: Session, microplan_id: str, new: NewIssue) -> Issue:
    _raise(session, microplan_id, [new])
    issue = find_issue(session, microplan_id, new.dedupe_key)
    assert issue is not None
    return issue


def _raise(session: Session, microplan_id: str, found: Collection[NewIssue]) -> None:
    if not found:
        return
    rows = [
        {
            "id": row_id("iss"),
            "microplan_id": microplan_id,
            "status": IssueStatus.OPEN,
            "type": new.type,
            "severity": new.severity,
            "rule": new.rule,
            "message": new.message,
            "dedupe_key": new.dedupe_key,
            "location_id": new.location_id,
            "field": new.field,
            "evidence": new.evidence,
            "suggested_fix": new.suggested_fix,
            "map_point": f"SRID=4326;POINT({new.at[1]} {new.at[0]})" if new.at else None,
        }
        for new in found
    ]
    insert = pg_insert(Issue)
    not_decided = {"status": IssueStatus.OPEN.value, "decision_note": None, "decided_by": None}
    stmt = insert.on_conflict_do_update(
        constraint="uq_issue_microplan_id_dedupe_key",
        set_={col: insert.excluded[col] for col in _REFRESHED_ON_RERUN} | not_decided | {"decided_at": None},
        # What the user decided is left alone.
        where=or_(Issue.status == IssueStatus.OPEN.value, Issue.decided_by == Actor.system().id),
    )
    session.connection().execute(stmt, rows)  # one batch; the ORM would split it by empty columns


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
    _raise(session, microplan_id, found)
    stmt = select(Issue.id).where(
        Issue.microplan_id == microplan_id,
        Issue.rule.in_(rules),
        Issue.status == IssueStatus.OPEN.value,
        Issue.dedupe_key.not_in([new.dedupe_key for new in found]),
    )
    if about is not None:
        stmt = stmt.where(Issue.evidence.contains(about))
    close_issues(session, microplan_id, list(session.scalars(stmt)), note)


def close_issues(session: Session, microplan_id: str, issue_ids: list[str], note: str) -> None:
    """The engine closes them itself. In bulk: one new rate can solve thousands of suggestions."""
    if not issue_ids:
        return
    engine = Actor.system()
    session.execute(
        update(Issue)
        .where(Issue.id == any_(literal(issue_ids, ARRAY(Text))))
        .values(
            status=IssueStatus.ACCEPTED,
            decision_note=note,
            decided_by=engine.id,
            decided_at=datetime.now(UTC),
            asked_team_by=None,
            asked_team_at=None,
        )
        .execution_options(synchronize_session="fetch")
    )
    closed = {
        "field": "status",
        "before": IssueStatus.OPEN.value,
        "after": IssueStatus.ACCEPTED.value,
        "reason": note,
    }
    entries = [closed | {"target_id": id_, "issue_id": id_} for id_ in issue_ids]
    record_many(session, microplan_id, engine, DECIDE, target_table="issue", entries=entries)


def find_issue(session: Session, microplan_id: str, dedupe_key: str) -> Issue | None:
    """The issue for one finding, as it is in the database now."""
    stmt = select(Issue).where(Issue.microplan_id == microplan_id, Issue.dedupe_key == dedupe_key)
    return session.scalar(stmt, execution_options={"populate_existing": True})


def list_issues(session: Session, microplan_id: str) -> list[Issue]:
    """Open first, then blocking -> warning -> info, then oldest first (Ch 11.9).

    One check raises its issues at the same moment; those are sorted by their text, so by place.
    """
    severity_rank = case(
        {IssueSeverity.BLOCKING.value: 0, IssueSeverity.WARNING.value: 1}, value=Issue.severity, else_=2
    )
    stmt = (
        select(Issue)
        .where(Issue.microplan_id == microplan_id)
        .order_by(
            (Issue.status != IssueStatus.OPEN.value), severity_rank, Issue.created_at, Issue.message, Issue.id
        )
    )
    return list(session.scalars(stmt))


def open_blocking_count(session: Session, microplan_id: str) -> int:
    stmt = select(func.count()).where(
        Issue.microplan_id == microplan_id,
        Issue.status == IssueStatus.OPEN.value,
        Issue.severity == IssueSeverity.BLOCKING.value,
    )
    return int(session.scalar(stmt) or 0)


def get_issue(session: Session, microplan_id: str, issue_id: str, *, lock: bool = False) -> Issue:
    issue = session.get(Issue, issue_id, with_for_update=lock or None, populate_existing=True)
    if issue is None or issue.microplan_id != microplan_id:
        raise NotFoundError(f"issue {issue_id!r} not found in microplan {microplan_id!r}")
    return issue


def decide_issue(
    session: Session,
    microplan_id: str,
    issue_id: str,
    decision: Decision,
    actor: Actor,
    *,
    note: str | None = None,
    ask_team: bool = False,
) -> Issue:
    """``ask_team``: this is the answer for now; somebody on the ground checks it."""
    issue = get_issue(session, microplan_id, issue_id, lock=True)
    if issue.status is not IssueStatus.OPEN:
        raise ConflictError(f"issue {issue_id} was already decided ({issue.status.value})")
    if issue.rule in SOLVED_BY_DOING and actor.type is ActorType.USER:
        raise ConflictError(f"this issue closes by itself: {SOLVED_BY_DOING[issue.rule]}")
    before = issue.status
    issue.status = IssueStatus(decision)
    issue.decision_note = note
    issue.decided_by = actor.id
    issue.decided_at = datetime.now(UTC)
    issue.asked_team_by = issue.asked_team_at = None  # this is the answer
    session.flush()
    record(
        session,
        microplan_id,
        actor,
        DECIDE,
        target_table="issue",
        target_id=issue.id,
        field="status",
        before=before.value,
        after=issue.status.value,
        issue_id=issue.id,
        reason=note,
    )
    if ask_team:
        mark_asked(session, issue, actor)
    return issue


def mark_asked(session: Session, issue: Issue, actor: Actor) -> None:
    issue.asked_team_by, issue.asked_team_at = actor.id, datetime.now(UTC)
    session.flush()
    _log_mark(session, issue, actor, ASK_TEAM, with_team=True)


def take_mark_away(session: Session, issue: Issue, actor: Actor, *, note: str | None = None) -> None:
    issue.asked_team_by = issue.asked_team_at = None
    session.flush()
    _log_mark(session, issue, actor, TEAM_DONE, with_team=False, note=note)


def _log_mark(
    session: Session, issue: Issue, actor: Actor, command: str, *, with_team: bool, note: str | None = None
) -> None:
    record(
        session,
        issue.microplan_id,
        actor,
        command,
        target_table="issue",
        target_id=issue.id,
        field="asked_team",
        before=not with_team,
        after=with_team,
        issue_id=issue.id,
        reason=note,
    )


def reopen_issue(session: Session, microplan_id: str, issue_id: str, actor: Actor) -> Issue:
    """The question is open again. What the decision changed is put back by ``planning/undo.py``."""
    issue = get_issue(session, microplan_id, issue_id, lock=True)
    if issue.status is IssueStatus.OPEN:
        raise ConflictError(f"issue {issue_id} is not decided")
    if issue.decided_by == Actor.system().id:
        raise ConflictError("this issue was closed by the engine, not by a decision")
    before = issue.status
    issue.status = IssueStatus.OPEN
    issue.decision_note = issue.decided_by = issue.decided_at = None
    issue.asked_team_by = issue.asked_team_at = None
    session.flush()
    record(
        session,
        microplan_id,
        actor,
        REOPEN,
        target_table="issue",
        target_id=issue.id,
        field="status",
        before=before.value,
        after=issue.status.value,
        issue_id=issue.id,
    )
    return issue
