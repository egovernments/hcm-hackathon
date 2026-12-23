"""What people changed in a plan and what came of it, read from the history (docs/database.md, Ch 12.4).

One entry for each decision about an issue and for each change by hand, newest first. A decision that was
taken back is not in it. Also the previews: what a decision or a change by hand would change, without
making it.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.db.models import (
    ChangeLog,
    Issue,
    IssueStatus,
    Location,
    LocationLevel,
    Microplan,
)
from app.adapters.hcm.boundary import BoundarySource
from app.domain.actor import Actor, ActorType
from app.services.history.change_log import history
from app.services.issues.commands import DECIDE, Decision, list_issues
from app.services.mapping.sheets import plan_profile
from app.services.planning.fixes import decide_and_fix
from app.services.planning.queries import Total, plan_view
from app.services.planning.undo import can_undo

CHANGES = {
    "set_override",
    "choose_value",
    "set_assumption",
    "add_settlement",
    "add_site",
    "set_position",
    "move_settlement",
    "remove_place",
}
NUMBERS_SHOWN = 30


@dataclass(frozen=True)
class Action:
    """One thing that was done: a number or rate changed, a place was added, moved, placed or removed."""

    command: str
    location_id: str | None  # empty: a rate of the whole plan
    place: str | None
    field: str | None
    before: Any  # for a village that moved: the names of the two sites
    after: Any


@dataclass(frozen=True)
class NumberChange:
    """A number of the plan that was calculated again."""

    location_id: str
    place: str
    level: LocationLevel
    field: str
    before: Any
    after: Any


@dataclass(frozen=True)
class Entry:
    seq: int
    at: datetime
    issue_id: str | None  # empty: changed by hand
    rule: str | None
    question: str | None
    decision: IssueStatus | None
    reason: str | None
    actions: list[Action]
    numbers: list[NumberChange]  # at most NUMBERS_SHOWN, only what the plan shows
    numbers_changed: int  # all of them
    can_undo: bool


@dataclass(frozen=True)
class TotalChange:
    field: str
    label: str
    unit: str | None
    before: float
    after: float


@dataclass(frozen=True)
class Preview:
    totals: list[TotalChange]
    entry: Entry
    closes: list[str]  # ids of other issues that this answers too
    opens: list[str]  # what the plan would ask next, in words


def plan_story(session: Session, plan: Microplan) -> list[Entry]:
    return _Reader(session, plan).entries(history(session, plan.id))


def preview_decision(
    session: Session,
    plan: Microplan,
    issue_id: str,
    decision: Decision,
    actor: Actor,
    *,
    edit: Mapping[str, Any] | None = None,
    boundaries: BoundarySource | None = None,
) -> Preview:
    """Really decides, reads the result, and takes everything back: so it can't differ from the decision."""
    plan_id = plan.id
    open_before = _open(session, plan_id)

    def decide() -> tuple[dict[str, str], Entry]:
        decide_and_fix(session, plan_id, issue_id, decision, actor, edit=edit, boundaries=boundaries)
        entry = next(e for e in plan_story(session, plan) if e.issue_id == issue_id)
        return _open(session, plan_id), entry

    totals, (open_after, entry) = preview_change(session, plan, decide)
    return Preview(
        totals=totals,
        entry=entry,
        closes=[id_ for id_ in open_before if id_ not in open_after and id_ != issue_id],
        opens=[message for id_, message in open_after.items() if id_ not in open_before],
    )


def preview_change[T](
    session: Session, plan: Microplan, change: Callable[[], T]
) -> tuple[list[TotalChange], T]:
    """Really makes the change, reads the totals and what ``change`` returns, and takes everything back.

    So a preview can't differ from the change itself; refused the same way, too.
    """
    before = plan_view(session, plan).totals
    trial = session.begin_nested()
    try:
        seen = change()
        after = plan_view(session, plan).totals
    finally:
        trial.rollback()
    return total_changes(before, after), seen


def total_changes(before: Sequence[Total], after: Sequence[Total]) -> list[TotalChange]:
    """Both of the same plan, so with the same measures in the same order."""
    return [
        TotalChange(b.field, b.label, b.unit, b.value, a.value) for b, a in zip(before, after, strict=True)
    ]


def _open(session: Session, microplan_id: str) -> dict[str, str]:
    return {i.id: i.message for i in list_issues(session, microplan_id) if i.status is IssueStatus.OPEN}


class _Reader:
    def __init__(self, session: Session, plan: Microplan) -> None:
        self._session, self._plan = session, plan
        self._order = [m["field"] for m in plan_profile(session, plan).measures]
        places = select(Location.id, Location.name, Location.level).where(Location.microplan_id == plan.id)
        self._places = {id_: (name, level) for id_, name, level in session.execute(places)}

    def entries(self, log: Sequence[ChangeLog]) -> list[Entry]:
        by_user = [row for row in log if row.actor_type == ActorType.USER]
        recalculated = [row for row in log if row.command == "recalculate"]
        decided = {row.issue_id: row for row in by_user if row.command == DECIDE}  # the last one of each
        done = [row for row in by_user if row.command in CHANGES]
        issues = {
            issue.id: issue
            for issue in self._session.scalars(
                select(Issue).where(
                    Issue.microplan_id == self._plan.id,
                    Issue.id.in_([id_ for id_ in decided if id_]),
                    Issue.status != IssueStatus.OPEN,
                    Issue.decided_by != Actor.system().id,
                )
            )
        }
        by_issue: dict[str, list[ChangeLog]] = {id_: [] for id_ in issues}
        for row in done:
            if row.issue_id in by_issue and row.seq > decided[row.issue_id].seq:
                by_issue[row.issue_id].append(row)
        entries = [
            self._entry(decided[id_], by_issue[id_], recalculated, issue) for id_, issue in issues.items()
        ]
        entries += [self._entry(row, [row], recalculated, None) for row in done if row.issue_id is None]
        return sorted(entries, key=lambda e: -e.seq)

    def _entry(
        self, start: ChangeLog, made: list[ChangeLog], recalculated: Iterable[ChangeLog], issue: Issue | None
    ) -> Entry:
        after = {row.seq for row in made}
        results = [row.payload for row in recalculated if row.payload.get("after_seq") in after]
        numbers = [
            number for result in results for change in result["changed"] if (number := self._number(change))
        ]
        numbers.sort(key=lambda n: (self._order.index(n.field), n.place))
        return Entry(
            seq=start.seq,
            at=start.at,
            issue_id=issue.id if issue else None,
            rule=issue.rule if issue else None,
            question=issue.message if issue else None,
            decision=issue.status if issue else None,
            reason=issue.decision_note if issue else start.reason,
            actions=[self._action(row) for row in made],
            numbers=numbers[:NUMBERS_SHOWN],
            numbers_changed=sum(result["changed_count"] for result in results),
            can_undo=issue is not None and can_undo(made),
        )

    def _number(self, change: Mapping[str, Any]) -> NumberChange | None:
        """Empty for what the plan does not show, and for a place that is gone."""
        id_, field = change["location"], change["field"]
        if field not in self._order or id_ not in self._places:
            return None
        name, level = self._places[id_]
        return NumberChange(id_, name, level, field, change["before"], change["after"])

    def _action(self, row: ChangeLog) -> Action:
        before, after, field = row.before, row.after, row.field
        if row.target_table == "location_value":
            id_: str | None = (row.target_id or "").rpartition(":")[0]
        elif row.command == "set_assumption":
            id_ = row.payload.get("location")
        else:
            id_ = row.target_id
        if row.command == "move_settlement":
            before, after = row.payload["from_site"], row.payload["to_site"]
        elif row.command in ("add_site", "remove_place", "set_position"):
            before = after = field = None  # the command and the place say it all
        name, _ = self._places.get(id_ or "", (None, None))
        if name is None and row.command != "set_assumption":  # it was removed later
            name = row.payload.get("name") or (row.before if row.command == "remove_place" else row.after)
            name = name if isinstance(name, str) else None
        return Action(row.command, id_, name, field, before, after)
