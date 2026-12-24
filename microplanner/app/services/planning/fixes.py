"""The user's decision about an issue; Accept and Edit also run its fix (docs/database.md, Ch 11.5)."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.db.models import Issue, IssueStatus, MicroplanStatus, Slot
from app.adapters.hcm.boundary import BoundarySource
from app.core.errors import ConflictError, InvalidInputError
from app.domain.actor import Actor
from app.services.boundary_matching.area import Area
from app.services.buildings.camp_issues import HAVE_A_NEXT_BEST
from app.services.buildings.checks import check_buildings
from app.services.issues.commands import Decision, decide_issue, get_issue
from app.services.microplans.commands import lock_microplan
from app.services.planning.commands import choose_values, lock_for_review, set_assumption, set_override
from app.services.planning.last_places import LAST_PLACE
from app.services.planning.places import (
    NewSettlement,
    NewSite,
    Placement,
    Position,
    add_settlement,
    add_site,
    hcm_area,
    move_settlement,
    set_positions,
)
from app.services.planning.rates import RateBook

ON_REJECT = "on_reject"  # in a fix: the slot that Reject chooses (choose_values only)
# What Edit may change. The rest says what the issue is about: another place would be another change.
EDITABLE = {
    "set_override": {"value"},
    "set_assumption": {"value"},
    "add_settlement": {"name", "served_by_id", "population", "latitude", "longitude"},
    "add_site": {"name", "latitude", "longitude"},
    "set_position": {"latitude", "longitude"},
    "move_settlement": {"served_by_id"},
}


def decide_and_fix(
    session: Session,
    microplan_id: str,
    issue_id: str,
    decision: Decision,
    actor: Actor,
    *,
    note: str | None = None,
    edit: Mapping[str, Any] | None = None,
    ask_team: bool = False,
    boundaries: BoundarySource | None = None,
) -> Issue:
    """One transaction: an issue is never accepted while its fix failed.

    ``edit``: the user's own values, for ``edited`` only. ``boundaries``: to check a code a fix brings.
    """
    if edit and decision != "edited":
        raise InvalidInputError("own values go with the decision 'edited'")
    hcm = None
    seen = get_issue(session, microplan_id, issue_id).suggested_fix
    if seen and seen.get("boundary_code") and decision != "rejected" and boundaries is not None:
        hcm = hcm_area(session, microplan_id, boundaries)
    plan = lock_microplan(session, microplan_id)  # before the issue, like every other command
    if plan.status is MicroplanStatus.FINAL:
        raise ConflictError("the plan is final; reopen the review to decide about it")
    issue = decide_issue(session, microplan_id, issue_id, decision, actor, note=note, ask_team=ask_team)
    fix = issue.suggested_fix  # read again under the lock
    if decision == "edited":
        fix = _edited(fix, edit or {})
    if fix and decision != "rejected":
        _run(session, issue, fix, actor, reason=note or issue.message, hcm=hcm)
    elif fix and ON_REJECT in fix:  # rejecting it changes something too: the file's value is used again
        _run(session, issue, fix | {"slot": fix[ON_REJECT]}, actor, reason=note or issue.message, hcm=hcm)
    look_again = decision == "rejected" and issue.rule in HAVE_A_NEXT_BEST
    if look_again and plan.status is MicroplanStatus.ISSUE_REVIEW:
        check_buildings(session, microplan_id, RateBook.load(session, microplan_id))
    return issue


def _edited(fix: dict[str, Any] | None, edit: Mapping[str, Any]) -> dict[str, Any]:
    if not fix:
        raise ConflictError("this issue has no fix to edit; accept or reject it")
    allowed = EDITABLE.get(fix["command"], set())
    if not edit or not edit.keys() <= allowed:
        raise InvalidInputError(f"this fix can be edited with: {', '.join(sorted(allowed))}")
    if edit.keys() & {"latitude", "longitude"}:
        fix = {k: v for k, v in fix.items() if k != "located_in_id"}  # a pin instead of the village
    return fix | dict(edit)


def _run(
    session: Session, issue: Issue, fix: dict[str, Any], actor: Actor, *, reason: str, hcm: Area | None
) -> None:
    values = {k: v for k, v in fix.items() if k not in ("command", ON_REJECT)}
    plan_id = issue.microplan_id
    match fix["command"]:
        case "set_override":
            set_override(session, plan_id, actor, **values, reason=reason, issue_id=issue.id)
        case "set_assumption":
            set_assumption(session, plan_id, actor, **values, note=reason, issue_id=issue.id)
        case "add_settlement":
            if values["population"] is None:
                raise InvalidInputError("nobody has counted the people here: edit it and enter a population")
            new = NewSettlement(**values)
            add_settlement(session, plan_id, actor, new, reason=reason, hcm=hcm, issue_id=issue.id)
        case "add_site":
            add_site(session, plan_id, actor, NewSite(**values), reason=reason, issue_id=issue.id)
        case "set_position":
            set_positions(session, plan_id, actor, [_placement(fix, reason, issue.id)])
        case "set_positions":
            set_positions(
                session, plan_id, actor, [_placement(p, reason, issue.id) for p in values["positions"]]
            )
        case "choose_values":
            slot = Slot(values.pop("slot"))
            choose_values(session, plan_id, actor, **values, slot=slot, reason=reason, issue_id=issue.id)
        case "move_settlement":
            move_settlement(session, plan_id, actor, **values, reason=reason, issue_id=issue.id)
        case _:
            raise ConflictError("this tool can't run the suggested fix yet")


def _placement(fix: Mapping[str, Any], reason: str, issue_id: str) -> Placement:
    where = {k: v for k, v in fix.items() if k not in ("command", "location_id")}
    return Placement(fix["location_id"], Position(**where), reason, issue_id)


def decide_all(
    session: Session,
    microplan_id: str,
    rule: str,
    decision: Decision,
    actor: Actor,
    *,
    note: str | None = None,
    boundaries: BoundarySource | None = None,
) -> int:
    """Every open issue of one kind, in one transaction: if one fix fails, nothing is decided.

    Returns how many the user decided. A fix can close others of the same kind: those are not counted.
    """
    if decision == "accepted" and (count := _place_all(session, microplan_id, rule, actor, note)):
        return count
    count = 0
    for issue_id in _open_ones(session, microplan_id, rule):
        if get_issue(session, microplan_id, issue_id).status is not IssueStatus.OPEN:
            continue
        decide_and_fix(session, microplan_id, issue_id, decision, actor, note=note, boundaries=boundaries)
        count += 1
    return count


def _place_all(session: Session, microplan_id: str, rule: str, actor: Actor, note: str | None) -> int:
    """Positions together: the plan and its buildings are checked again once, not after each site."""
    if rule != LAST_PLACE:
        return 0
    lock_for_review(session, microplan_id)
    placements = []
    for issue_id in _open_ones(session, microplan_id, rule):
        issue = decide_issue(session, microplan_id, issue_id, "accepted", actor, note=note)
        placements.append(_placement(issue.suggested_fix or {}, note or issue.message, issue.id))
    set_positions(session, microplan_id, actor, placements)
    return len(placements)


def _open_ones(session: Session, microplan_id: str, rule: str) -> list[str]:
    stmt = (
        select(Issue.id)
        .where(Issue.microplan_id == microplan_id, Issue.rule == rule, Issue.status == IssueStatus.OPEN.value)
        .order_by(Issue.created_at, Issue.message, Issue.id)
    )
    return list(session.scalars(stmt))
