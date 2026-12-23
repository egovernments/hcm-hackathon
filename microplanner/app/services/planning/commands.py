"""What a user can change in a built plan: numbers and rates (docs/database.md, Ch 8.7 and 9.5).

Adding and moving places is in :mod:`.places`.

Each command is one transaction: write the change, recalculate what depends on it, log both, run the
checks again. File values are never touched.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select, union
from sqlalchemy.orm import Session

from app.adapters.db.models import (
    ChangeLog,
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
from app.services.history.change_log import record, record_many
from app.services.mapping.sheets import plan_profile
from app.services.master_data import plan_master_data
from app.services.microplans.commands import change_status, lock_microplan
from app.services.planning.fields import LARGEST, PlanFields
from app.services.planning.issues import check_numbers
from app.services.planning.rates import RateBook, RateChange, find_rate, template_rates
from app.services.planning.store import Change, load_numbers, save_changes

WAS = "was"  # in the payload of a history row: what :mod:`.undo` needs to take the change back
LOGGED = 100  # a history row lists this many changed numbers and counts the rest
SMALLEST_RATE = 0.001
CHANGED_SINCE = "this was changed again after the decision; change it back by hand"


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
        _choose(number, slot, actor, datetime.now(UTC))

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


def choose_values(
    session: Session,
    microplan_id: str,
    actor: Actor,
    *,
    field: str,
    location_ids: list[str],
    slot: Slot,
    reason: str,
    issue_id: str | None = None,
) -> None:
    """:func:`choose_value` for many places at once (an issue's fix), calculated and checked once."""
    reason = need_reason(reason)
    plan = lock_for_review(session, microplan_id)
    fields = PlanFields(plan_profile(session, plan))
    places = [get_location(session, plan.id, id_) for id_ in dict.fromkeys(location_ids)]
    for place in places:
        fields.check_field(place.level, field)
    numbers = load_numbers(session, plan.id, {p.served_by_id or p.id for p in places})
    before, now = numbers.snapshot(), datetime.now(UTC)
    entries = []
    for place in places:
        number = numbers.values[place.id].get(field) or PlanValue(field)
        old, was = number.final_value, number.choice()
        try:
            _choose(number, slot, actor, now)
        except ConflictError as exc:
            raise ConflictError(f"{place.name}: {exc}") from exc
        entries.append(
            {
                "target_id": f"{place.id}:{field}",
                "field": field,
                "before": old,
                "after": number.final_value,
                "reason": reason,
                "issue_id": issue_id,
                "payload": {"chosen": number.chosen, WAS: was},
            }
        )
    rates = RateBook.load(session, plan.id)
    numbers.calculate(fields, rates)
    changes = save_changes(session, plan.id, before, numbers.values)
    logged = record_many(
        session, plan.id, actor, "choose_value", target_table="location_value", entries=entries
    )
    chosen = {(p.id, field) for p in places}
    others = [c for c in changes if (c.location_id, c.field) not in chosen]
    log_recalculated(session, plan.id, others, logged[-1].seq)
    check_numbers(session, plan.id, fields, rates)


def restore_choices(
    session: Session, microplan_id: str, actor: Actor, made: list[ChangeLog], *, reason: str
) -> None:
    """Take back what these history rows of ``choose_value`` say, calculated and checked once."""
    plan = lock_for_review(session, microplan_id)
    fields = PlanFields(plan_profile(session, plan))
    targets = [(row, *(row.target_id or "").rpartition(":")[::2]) for row in made]
    places = {id_: get_location(session, plan.id, id_) for _, id_, _ in targets}
    numbers = load_numbers(session, plan.id, {p.served_by_id or p.id for p in places.values()})
    before = numbers.snapshot()
    entries = []
    for row, location_id, field in reversed(targets):
        number = numbers.values[location_id].get(field)
        if number is None or number.updated_by is None or number.chosen != Slot(row.payload["chosen"]):
            raise ConflictError(CHANGED_SINCE)
        old, was = number.final_value, number.choice()
        number.restore(row.payload[WAS])
        entries.append(
            {
                "target_id": row.target_id,
                "field": field,
                "before": old,
                "after": number.final_value,
                "reason": reason,
                "issue_id": row.issue_id,
                "payload": {"chosen": number.chosen, WAS: was},
            }
        )
    rates = RateBook.load(session, plan.id)
    numbers.calculate(fields, rates)
    changes = save_changes(session, plan.id, before, numbers.values)
    logged = record_many(
        session, plan.id, actor, "restore_value", target_table="location_value", entries=entries
    )
    restored = {(location_id, field) for _, location_id, field in targets}
    log_recalculated(
        session, plan.id, [c for c in changes if (c.location_id, c.field) not in restored], logged[-1].seq
    )
    check_numbers(session, plan.id, fields, rates)


def _choose(number: PlanValue, slot: Slot, actor: Actor, at: datetime) -> None:
    if number.slot(slot) is None:
        raise ConflictError(f"{number.field} has no {slot.value} value here")
    if slot is Slot.FILE and NO_CODE in number.flags:
        raise ConflictError(f"the file's {number.field} is not one of the allowed codes")
    number.choose(slot, actor.id, at)


def restore_number(
    session: Session, microplan_id: str, actor: Actor, made: ChangeLog, *, reason: str
) -> None:
    """Take back what this history row of ``set_override`` says: the choice before it counts again."""
    location_id, _, field = (made.target_id or "").rpartition(":")

    def change(_: Location, __: PlanFields, number: PlanValue) -> None:
        if number.user_value != made.after or number.chosen is not Slot.USER:
            raise ConflictError(CHANGED_SINCE)
        number.restore(made.payload[WAS])

    _change_number(
        session,
        microplan_id,
        actor,
        change,
        location_id=location_id,
        field=field,
        command="restore_value",
        reason=reason,
        issue_id=made.issue_id,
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
    old, was = number.final_value, number.choice()
    change(place, fields, number)
    if number.is_empty:  # it only existed because of the user
        del numbers.values[place.id][field]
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
        payload={"chosen": number.chosen, WAS: was},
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
    rates = _RateWriter(session, plan, actor)
    logged = rates.write(key, value, location_id, note=note, issue_id=issue_id)
    if plan.status is MicroplanStatus.ISSUE_REVIEW and logged.before != logged.after:
        _recalculate(session, plan, rates.profile, None if location_id is None else [location_id], logged.seq)


def apply_rates(
    session: Session, microplan_id: str, actor: Actor, changes: Sequence[RateChange], *, reason: str
) -> None:
    """Several rates at once, as tried out (:mod:`.try_out`): each logged with the reason, one recalculation.

    Only in a built plan: what was tried out are its numbers.
    """
    reason = need_reason(reason)
    plan = lock_for_review(session, microplan_id)
    check_rate_changes(session, plan.id, changes)
    rates = _RateWriter(session, plan, actor)
    logged = [rates.write(c.key, c.value, c.location_id, note=reason) for c in changes]
    changed = [c for c, row in zip(changes, logged, strict=True) if row.before != row.after]
    if not changed:
        return
    areas = {c.location_id for c in changed if c.location_id is not None}
    whole_plan = any(c.location_id is None for c in changed)
    first = next(row for row in logged if row.before != row.after)
    _recalculate(session, plan, rates.profile, None if whole_plan else sorted(areas), first.seq)


def check_rate_changes(session: Session, microplan_id: str, changes: Sequence[RateChange]) -> None:
    """Rates the plan has, numbers a rate can be, health areas of this plan; each rate and place once."""
    seen = {(c.key, c.location_id) for c in changes}
    if len(seen) != len(changes):
        raise InvalidInputError("each rate can be changed only once for the plan and once per health area")
    keys = set(
        session.scalars(
            select(PlanAssumption.key).where(
                PlanAssumption.microplan_id == microplan_id, PlanAssumption.location_id.is_(None)
            )
        )
    )
    for change in changes:
        if change.key not in keys:
            raise NotFoundError(f"the plan has no rate {change.key!r}")
        if change.value is not None:
            _check_rate(change.key, change.value)
    wanted = {c.location_id for c in changes if c.location_id is not None}
    places = select(Location.id, Location.level).where(
        Location.microplan_id == microplan_id, Location.id.in_(sorted(wanted))
    )
    found = {id_: level for id_, level in session.execute(places)}
    for location_id in sorted(wanted):
        if location_id not in found:
            raise NotFoundError(f"location {location_id!r} not found in this plan")
        if found[location_id] is not LocationLevel.HEALTH_AREA:
            raise InvalidInputError("a rate can differ per health area only")


class _RateWriter:
    """Writes rates of one plan and logs each one; the caller recalculates once."""

    def __init__(self, session: Session, plan: Microplan, actor: Actor) -> None:
        self._session, self._plan, self._actor = session, plan, actor
        self.profile = plan_profile(session, plan)
        self._origins = {r["key"]: r for r in template_rates(self.profile, plan_master_data(session, plan))}

    def write(
        self,
        key: str,
        value: float | None,
        location_id: str | None,
        *,
        note: str | None,
        issue_id: str | None = None,
    ) -> ChangeLog:
        session, plan = self._session, self._plan
        of_plan = find_rate(session, plan.id, key, None)
        if of_plan is None:
            raise NotFoundError(f"the plan has no rate {key!r}")
        if value is not None:
            _check_rate(key, value)
        was = _rate_state(of_plan if location_id is None else find_rate(session, plan.id, key, location_id))
        if location_id is None:
            origin = self._origins.get(key, {"note": None, "source": RateSource.TEMPLATE})
            before, after = _set_plan_rate(
                of_plan, value, self._actor, note or origin["note"], origin["source"]
            )
        else:
            area = get_location(session, plan.id, location_id)
            if area.level is not LocationLevel.HEALTH_AREA:
                raise InvalidInputError("a rate can differ per health area only")
            before, after = _set_area_rate(session, of_plan, area.id, value, by=self._actor, note=note)
        session.flush()
        return record(
            session,
            plan.id,
            self._actor,
            "set_assumption",
            target_table="plan_assumption",
            target_id=of_plan.id if location_id is None else None,
            field=key,
            before=before,
            after=after,
            reason=note,
            issue_id=issue_id,
            payload=({"location": location_id} if location_id else {}) | {WAS: was},
        )


def restore_rate(session: Session, microplan_id: str, actor: Actor, made: ChangeLog, *, reason: str) -> None:
    """Take back what this history row of ``set_assumption`` says."""
    plan = lock_for_review(session, microplan_id)
    location_id, was = made.payload.get("location"), made.payload[WAS]
    rate = find_rate(session, plan.id, made.field or "", location_id)
    if rate is None or rate.value != made.after:
        raise ConflictError(CHANGED_SINCE)
    if was is None:  # the health area had no rate of its own
        session.delete(rate)
    else:
        for name, value in was.items():
            setattr(rate, name, value)
        rate.changed_at = datetime.fromisoformat(was["changed_at"]) if was["changed_at"] else None
    session.flush()
    logged = record(
        session,
        plan.id,
        actor,
        "restore_rate",
        target_table="plan_assumption",
        target_id=made.target_id,
        field=made.field,
        before=made.after,
        after=made.before,
        reason=reason,
        issue_id=made.issue_id,
        payload={"location": location_id} if location_id else {},
    )
    areas = None if location_id is None else [location_id]
    _recalculate(session, plan, plan_profile(session, plan), areas, logged.seq)


def _rate_state(rate: PlanAssumption | None) -> dict[str, Any] | None:
    if rate is None:
        return None
    return {
        "value": rate.value,
        "source": rate.source,
        "is_confirmed": rate.is_confirmed,
        "note": rate.note,
        "changed_by": rate.changed_by,
        "changed_at": rate.changed_at.isoformat() if rate.changed_at else None,
    }


def _recalculate(
    session: Session, plan: Microplan, profile: Profile, area_ids: Sequence[str] | None, after_seq: int
) -> None:
    """Rates changed: for these health areas, or (None) for the whole plan."""
    fields, rates = PlanFields(profile), RateBook.load(session, plan.id)
    numbers = load_numbers(session, plan.id, None if area_ids is None else _sites_of_areas(session, area_ids))
    old = numbers.snapshot()
    numbers.calculate(fields, rates)
    changes = save_changes(session, plan.id, old, numbers.values)
    log_recalculated(session, plan.id, changes, after_seq)
    check_numbers(session, plan.id, fields, rates)


def _check_rate(key: str, value: float) -> None:
    if isinstance(value, bool) or not isinstance(value, int | float):
        raise InvalidInputError(f"{key} must be a number")
    if not SMALLEST_RATE <= value <= LARGEST:
        raise InvalidInputError(f"{key} must be between {SMALLEST_RATE} and {LARGEST}")


def _set_plan_rate(
    rate: PlanAssumption, value: float | None, actor: Actor, note: str | None, origin: RateSource
) -> tuple[float, float]:
    before = rate.value
    rate.value = rate.default_value if value is None else value
    rate.source = origin if rate.value == rate.default_value else RateSource.USER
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


def _sites_of_areas(session: Session, area_ids: Sequence[str]) -> list[str]:
    """Their own sites, and sites elsewhere that serve one of their villages."""
    inside = select(Location.id).where(Location.parent_id.in_(area_ids), Location.level == LocationLevel.SITE)
    serving = select(Location.served_by_id).where(
        Location.parent_id.in_(area_ids), Location.level == LocationLevel.SETTLEMENT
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
