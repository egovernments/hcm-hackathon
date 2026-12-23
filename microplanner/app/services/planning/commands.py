"""What a user can change in a built plan: numbers and rates (docs/database.md, Ch 8.7 and 9.5).

Adding and moving places is in :mod:`.places`.

Each command is one transaction: write the change, recalculate what depends on it, log both, run the
checks again. File values are never touched.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select, union
from sqlalchemy.orm import Session

from app.adapters.db.models import (
    Location,
    LocationLevel,
    Microplan,
    MicroplanStatus,
    PlanAssumption,
    RateSource,
    Slot,
)
from app.core.errors import ConflictError, InvalidInputError, NotFoundError
from app.domain.actor import Actor
from app.domain.profile import Profile
from app.services.calculation.numbers import NO_CODE, PlanValue, new_value
from app.services.history.change_log import record
from app.services.mapping.sheets import plan_profile
from app.services.microplans.commands import change_status, lock_microplan
from app.services.planning.fields import LARGEST, PlanFields
from app.services.planning.issues import check_numbers
from app.services.planning.rates import RateBook, find_rate, template_rates
from app.services.planning.store import Change, load_numbers, save_changes

LOGGED = 100  # a history row lists this many changed numbers and counts the rest
SMALLEST_RATE = 0.001


def reopen_plan(session: Session, microplan_id: str, actor: Actor) -> None:
    """Back to the mapping, to correct it and build again. The user's numbers and rates stay."""
    plan = lock_microplan(session, microplan_id)
    if plan.status is not MicroplanStatus.ISSUE_REVIEW:
        raise ConflictError(f"only a plan in issue_review can be reopened; it is {plan.status.value}")
    change_status(session, plan.id, MicroplanStatus.MAPPING_REVIEW, actor, reason="reopened")


# ---------------------------------------------------------------- numbers
def set_override(
    session: Session,
    microplan_id: str,
    actor: Actor,
    *,
    location_id: str,
    field: str,
    value: Any,
    reason: str,
    issue_id: str | None = None,
) -> None:
    """The user's own number. It wins until they choose another version."""
    reason = need_reason(reason)

    def change(place: Location, fields: PlanFields, number: PlanValue) -> None:
        checked = fields.check_value(place.level, field, value)
        number.set_user(checked, reason, actor.id, datetime.now(UTC))

    _change_number(
        session,
        microplan_id,
        actor,
        change,
        location_id=location_id,
        field=field,
        command="set_override",
        reason=reason,
        issue_id=issue_id,
    )


def choose_value(
    session: Session,
    microplan_id: str,
    actor: Actor,
    *,
    location_id: str,
    field: str,
    slot: Slot,
    reason: str,
) -> None:
    """Which version counts: the file's, the calculated or the user's own."""
    reason = need_reason(reason)

    def change(_: Location, __: PlanFields, number: PlanValue) -> None:
        if number.slot(slot) is None:
            raise ConflictError(f"{field} has no {slot.value} value here")
        if slot is Slot.FILE and NO_CODE in number.flags:
            raise ConflictError(f"the file's {field} is not one of the allowed codes")
        number.choose(slot, actor.id, datetime.now(UTC))

    _change_number(
        session,
        microplan_id,
        actor,
        change,
        location_id=location_id,
        field=field,
        command="choose_value",
        reason=reason,
        issue_id=None,
    )


def need_reason(reason: str) -> str:
    """Whoever reviews the plan must be able to see why a number is not the calculated one."""
    text = " ".join(reason.split())
    if not text:
        raise InvalidInputError("say in a few words why")
    return text


def _change_number(
    session: Session,
    microplan_id: str,
    actor: Actor,
    change: Callable[[Location, PlanFields, PlanValue], None],
    *,
    location_id: str,
    field: str,
    command: str,
    reason: str,
    issue_id: str | None,
) -> None:
    plan = lock_for_review(session, microplan_id)
    place = get_location(session, plan.id, location_id)
    fields = PlanFields(plan_profile(session, plan))
    fields.check_field(place.level, field)
    # A village changes the sums of its site, and nothing else.
    numbers = load_numbers(session, plan.id, [place.served_by_id or place.id])
    before = numbers.snapshot()
    number = new_value(numbers.values[place.id], field, fields.unit(field))
    old = number.final_value
    change(place, fields, number)
    rates = RateBook.load(session, plan.id)
    numbers.calculate(fields, rates)
    changes = save_changes(session, plan.id, before, numbers.values)
    logged = record(
        session,
        plan.id,
        actor,
        command,
        target_table="location_value",
        target_id=f"{place.id}:{field}",
        field=field,
        before=old,
        after=number.final_value,
        reason=reason,
        issue_id=issue_id,
        payload={"chosen": number.chosen},
    )
    others = [c for c in changes if (c.location_id, c.field) != (place.id, field)]
    log_recalculated(session, plan.id, others, logged.seq)
    check_numbers(session, plan.id, fields, rates)


# ---------------------------------------------------------------- rates
def set_assumption(
    session: Session,
    microplan_id: str,
    actor: Actor,
    *,
    key: str,
    value: float | None,
    location_id: str | None = None,
    note: str | None = None,
    issue_id: str | None = None,
) -> None:
    """Change a rate for the whole plan, or for one health area. None = back to where it came from.

    Allowed as soon as the plan exists. The same value again confirms the rate.
    """
    plan = lock_microplan(session, microplan_id)
    if plan.status in (MicroplanStatus.ENGINE_RUNNING, MicroplanStatus.FINAL):
        raise ConflictError(f"rates can't be changed while the plan is {plan.status.value}")
    of_plan = find_rate(session, plan.id, key, None)
    if of_plan is None:
        raise NotFoundError(f"the plan has no rate {key!r}")
    if value is not None:
        _check_rate(key, value)
    profile = plan_profile(session, plan)
    if location_id is None:
        before, after = _set_plan_rate(of_plan, value, actor, note or _template_note(profile, key))
    else:
        area = get_location(session, plan.id, location_id)
        if area.level is not LocationLevel.HEALTH_AREA:
            raise InvalidInputError("a rate can differ per health area only")
        before, after = _set_area_rate(session, of_plan, area.id, value, by=actor, note=note)
    session.flush()
    logged = record(
        session,
        plan.id,
        actor,
        "set_assumption",
        target_table="plan_assumption",
        target_id=of_plan.id if location_id is None else None,
        field=key,
        before=before,
        after=after,
        reason=note,
        issue_id=issue_id,
        payload={"location": location_id} if location_id else {},
    )
    if plan.status is MicroplanStatus.ISSUE_REVIEW and before != after:
        fields, rates = PlanFields(profile), RateBook.load(session, plan.id)
        sites = None if location_id is None else _sites_of_area(session, location_id)
        numbers = load_numbers(session, plan.id, sites)
        old = numbers.snapshot()
        numbers.calculate(fields, rates)
        changes = save_changes(session, plan.id, old, numbers.values)
        log_recalculated(session, plan.id, changes, logged.seq)
        check_numbers(session, plan.id, fields, rates)


def _check_rate(key: str, value: float) -> None:
    if isinstance(value, bool) or not isinstance(value, int | float):
        raise InvalidInputError(f"{key} must be a number")
    if not SMALLEST_RATE <= value <= LARGEST:
        raise InvalidInputError(f"{key} must be between {SMALLEST_RATE} and {LARGEST}")


def _template_note(profile: Profile, key: str) -> str | None:
    return next((r["note"] for r in template_rates(profile) if r["key"] == key), None)


def _set_plan_rate(
    rate: PlanAssumption, value: float | None, actor: Actor, note: str | None
) -> tuple[float, float]:
    before = rate.value
    rate.value = rate.default_value if value is None else value
    rate.source = RateSource.TEMPLATE if rate.value == rate.default_value else RateSource.USER
    rate.is_confirmed = value is not None
    rate.changed_by, rate.changed_at, rate.note = actor.id, datetime.now(UTC), note
    return before, rate.value


def _set_area_rate(
    session: Session,
    of_plan: PlanAssumption,
    area_id: str,
    value: float | None,
    *,
    by: Actor,
    note: str | None,
) -> tuple[float, float]:
    own = find_rate(session, of_plan.microplan_id, of_plan.key, area_id)
    before = own.value if own else of_plan.value
    if value is None:
        if own is None:
            raise ConflictError(f"this health area has no {of_plan.key} of its own")
        session.delete(own)
        return before, of_plan.value
    if own is None:
        own = PlanAssumption(
            microplan_id=of_plan.microplan_id,
            key=of_plan.key,
            category=of_plan.category,
            unit=of_plan.unit,
            default_value=of_plan.default_value,
            source=RateSource.USER,
            location_id=area_id,
        )
        session.add(own)
    own.value, own.is_confirmed, own.note = value, True, note
    own.changed_by, own.changed_at = by.id, datetime.now(UTC)
    return before, value


def _sites_of_area(session: Session, area_id: str) -> list[str]:
    """Its own sites, and sites elsewhere that serve one of its villages."""
    inside = select(Location.id).where(Location.parent_id == area_id, Location.level == LocationLevel.SITE)
    serving = select(Location.served_by_id).where(
        Location.parent_id == area_id, Location.level == LocationLevel.SETTLEMENT
    )
    return [id_ for id_ in session.scalars(union(inside, serving)) if id_ is not None]


# ---------------------------------------------------------------- shared
def get_location(session: Session, microplan_id: str, location_id: str) -> Location:
    place = session.get(Location, location_id)
    if place is None or place.microplan_id != microplan_id:
        raise NotFoundError(f"location {location_id!r} not found in this plan")
    return place


def lock_for_review(session: Session, microplan_id: str) -> Microplan:
    plan = lock_microplan(session, microplan_id)
    if plan.status is not MicroplanStatus.ISSUE_REVIEW:
        raise ConflictError(f"the plan can only be changed during issue_review; it is {plan.status.value}")
    return plan


def log_recalculated(session: Session, microplan_id: str, changes: list[Change], after_seq: int) -> None:
    if not changes:
        return
    record(
        session,
        microplan_id,
        Actor.system(),
        "recalculate",
        target_table="location_value",
        after=f"{len(changes)} numbers changed",
        payload={
            "after_seq": after_seq,
            "changed_count": len(changes),
            "changed": [c.as_json() for c in changes[:LOGGED]],
        },
    )
