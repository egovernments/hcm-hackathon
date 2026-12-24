"""Take a decision about an issue back, with everything its fix changed (docs/database.md, Ch 11.5).

The history is the source: a decision leaves one row for each change, with what was there before. They are
put back newest first, as new changes with their own rows, so nothing is ever removed from the history.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.adapters.db.models import ChangeLog, Issue, Location, PointSource
from app.core.errors import ConflictError, NotFoundError
from app.domain.actor import Actor, ActorType
from app.services.buildings.camp_issues import HAVE_A_NEXT_BEST
from app.services.buildings.checks import check_buildings
from app.services.history.change_log import record
from app.services.issues.commands import DECIDE, get_issue, reopen_issue
from app.services.planning.commands import (
    CHANGED_SINCE,
    WAS,
    get_location,
    lock_for_review,
    restore_choices,
    restore_number,
    restore_rate,
)
from app.services.planning.places import PlaceChange, position_of
from app.services.planning.positions import follow_villages, put_at
from app.services.planning.rates import RateBook

REASON = "The decision was taken back"
ADDED = ("add_settlement", "add_site")


def undo_decision(session: Session, microplan_id: str, issue_id: str, actor: Actor) -> Issue:
    """The question is open again and the plan is as before it was answered. One transaction."""
    lock_for_review(session, microplan_id)  # before the issue, like every other command
    made = changes_of(session, get_issue(session, microplan_id, issue_id))
    if not can_undo(made):
        raise ConflictError("this decision is older than Undo; change the plan by hand")
    # Open before the checks run again, so that they find it open and bring it up to date.
    issue = reopen_issue(session, microplan_id, issue_id, actor)
    if not made:
        if issue.rule in HAVE_A_NEXT_BEST:  # the next best was suggested instead
            check_buildings(session, microplan_id, RateBook.load(session, microplan_id))
    elif made[0].command == "set_override":
        restore_number(session, microplan_id, actor, made[0], reason=REASON)
    elif made[0].command == "choose_value":
        restore_choices(session, microplan_id, actor, made, reason=REASON)
    elif made[0].command == "set_assumption":
        restore_rate(session, microplan_id, actor, made[0], reason=REASON)
    else:
        _restore_places(session, microplan_id, actor, made)
    return get_issue(session, microplan_id, issue_id)


def changes_of(session: Session, issue: Issue) -> list[ChangeLog]:
    """What the last decision about it changed, in the order it happened."""
    decided = (
        select(func.max(ChangeLog.seq))
        .where(ChangeLog.issue_id == issue.id, ChangeLog.command == DECIDE)
        .scalar_subquery()
    )
    stmt = (
        select(ChangeLog)
        .where(
            ChangeLog.issue_id == issue.id,
            ChangeLog.seq > decided,
            ChangeLog.actor_type == ActorType.USER,
            ChangeLog.target_table != "issue",  # "ask the team" changes nothing in the plan
        )
        .order_by(ChangeLog.seq)
    )
    return list(session.scalars(stmt))


def can_undo(made: Sequence[ChangeLog]) -> bool:
    """Rows from before there was an Undo don't say what was there."""
    return all(row.command in ADDED or WAS in row.payload for row in made)


def _restore_places(session: Session, microplan_id: str, actor: Actor, made: list[ChangeLog]) -> None:
    """Together, so that the plan is calculated and checked once."""
    change = PlaceChange(session, microplan_id)
    places = {row.target_id: _still_there(session, microplan_id, row) for row in made}
    sites = {str(row.before) for row in made if row.command == "move_settlement"}
    sites |= {p.served_by_id or p.id for p in places.values()}
    change.load(sites)
    for row in reversed(made):
        place = places[row.target_id]
        if row.command in ADDED:
            logged = change.remove(place, actor, reason=REASON, issue_id=row.issue_id)
        elif row.command == "move_settlement":
            if place.served_by_id != row.after:
                raise ConflictError(CHANGED_SINCE)
            old = get_location(session, microplan_id, str(row.before))
            logged = change.move(place, old, actor, reason=REASON, issue_id=row.issue_id)
            place.moved_by = row.payload[WAS]
        else:
            logged = _put_back(session, place, actor, row)
    change.finish(logged.seq)


def _still_there(session: Session, microplan_id: str, row: ChangeLog) -> Location:
    try:
        return get_location(session, microplan_id, row.target_id or "")
    except NotFoundError as exc:
        raise ConflictError(CHANGED_SINCE) from exc


def _put_back(session: Session, place: Location, actor: Actor, row: ChangeLog) -> ChangeLog:
    now, was = position_of(session, place), dict(row.before or {})
    if not _is_same(now, dict(row.after or {})):
        raise ConflictError(CHANGED_SINCE)
    if was["located_in_id"]:
        village = get_location(session, place.microplan_id, was["located_in_id"])
        put_at(place, village=village, latitude=None, longitude=None)
    elif was["latitude"] is None:
        place.located_in_id = place.point = place.point_source = None
    else:
        put_at(place, village=None, latitude=was["latitude"], longitude=was["longitude"])
        place.point_source = PointSource(row.payload[WAS])
    place.is_temporary = was["is_temporary"]
    session.flush()
    follow_villages(session, place.microplan_id)
    return record(
        session,
        place.microplan_id,
        actor,
        "restore_position",
        target_table="location",
        target_id=place.id,
        field="point",
        before=now,
        after=position_of(session, place),
        reason=REASON,
        issue_id=row.issue_id,
        payload={"name": place.name},
    )


def _is_same(now: dict[str, Any], then: dict[str, Any]) -> bool:
    if now["located_in_id"] and now["located_in_id"] == then["located_in_id"]:
        return bool(now["is_temporary"] == then["is_temporary"])  # the village may have moved, not the site
    return now == then
