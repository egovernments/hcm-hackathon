"""Add, move and remove places of a built plan (docs/database.md, Ch 7.7 and 11.5).

Like every change to the plan: one transaction, only the sites it touches are recalculated, the history
says who and why, and the checks run again. A rebuild keeps these changes (see :mod:`.tree`).
"""

from __future__ import annotations

from collections.abc import Collection
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.db.models import Location, LocationLevel, Microplan, PointSource
from app.adapters.hcm.boundary import BoundarySource
from app.core.errors import ConflictError, InvalidInputError
from app.domain.actor import Actor
from app.services.boundary_matching.area import Area
from app.services.boundary_matching.names import SETTLEMENT
from app.services.calculation.numbers import Values, new_value
from app.services.history.change_log import record
from app.services.mapping.sheets import plan_profile
from app.services.microplans.commands import get_microplan
from app.services.planning.build import set_facts
from app.services.planning.commands import get_location, lock_for_review, log_recalculated, need_reason
from app.services.planning.fields import PlanFields
from app.services.planning.issues import check_numbers
from app.services.planning.rates import RateBook
from app.services.planning.store import Change, Numbers, load_numbers, save_changes
from app.services.planning.tree import usable_point
from app.utils.text import norm

POPULATION = "population"


@dataclass(frozen=True)
class NewSettlement:
    name: str
    health_area_id: str
    served_by_id: str
    population: Any  # checked like every number a user types
    boundary_code: str | None = None  # empty: HCM does not have it
    latitude: float | None = None
    longitude: float | None = None


@dataclass(frozen=True)
class NewSite:
    name: str
    health_area_id: str
    latitude: float | None = None
    longitude: float | None = None


def hcm_area(session: Session, microplan_id: str, boundaries: BoundarySource) -> Area:
    """HCM's part of the tree, to check a code with. Call it before the plan is locked: HCM can be slow."""
    plan = get_microplan(session, microplan_id)
    nodes = boundaries.descendants(plan.boundary_code)
    if not nodes or plan.level_map is None:
        raise ConflictError(f"HCM does not know the boundary {plan.boundary_code} of this plan")
    return Area(nodes, plan.level_map)


# ---------------------------------------------------------------- commands
def add_settlement(
    session: Session,
    microplan_id: str,
    actor: Actor,
    new: NewSettlement,
    *,
    reason: str,
    hcm: Area | None = None,
    issue_id: str | None = None,
) -> Location:
    """A village the files missed. ``hcm`` is needed for a ``boundary_code``."""
    reason = need_reason(reason)
    change = _Change(session, microplan_id)
    area = _health_area(session, change.plan, new.health_area_id)
    site = _site(session, change.plan, new.served_by_id)
    if new.boundary_code is not None:
        _check_code(session, change.plan, area, new.boundary_code, hcm)
    village = _new_place(session, area, LocationLevel.SETTLEMENT, new)
    village.served_by_id, village.boundary_code, village.added_by = site.id, new.boundary_code, actor.id
    session.add(village)
    session.flush()

    numbers = change.load([site.id])
    values = numbers.values[village.id]
    set_facts(values, {}, village.level, change.fields)
    people = change.fields.check_value(village.level, POPULATION, new.population)
    population = new_value(values, POPULATION, change.fields.unit(POPULATION))
    population.set_user(people, reason, actor.id, datetime.now(UTC))
    logged = record(
        session,
        change.plan.id,
        actor,
        "add_settlement",
        target_table="location",
        target_id=village.id,
        field=POPULATION,  # the plan's total changes by this much, and the final check asks who did it
        after=people,
        reason=reason,
        issue_id=issue_id,
        payload={
            "name": village.name,
            "health_area": area.name,
            "site": site.name,
            "boundary_code": village.boundary_code,
        },
    )
    change.finish(logged.seq, known=(village.id, POPULATION))
    return village


def add_site(
    session: Session,
    microplan_id: str,
    actor: Actor,
    new: NewSite,
    *,
    reason: str,
    issue_id: str | None = None,
) -> Location:
    """It gets numbers as soon as a village is moved to it."""
    reason = need_reason(reason)
    change = _Change(session, microplan_id)
    area = _health_area(session, change.plan, new.health_area_id)
    site = _new_place(session, area, LocationLevel.SITE, new)
    site.added_by = actor.id
    session.add(site)
    session.flush()
    numbers = change.load([site.id])
    set_facts(numbers.values[site.id], {}, site.level, change.fields)
    logged = record(
        session,
        change.plan.id,
        actor,
        "add_site",
        target_table="location",
        target_id=site.id,
        after=site.name,
        reason=reason,
        issue_id=issue_id,
        payload={"health_area": area.name},
    )
    change.finish(logged.seq)
    return site


def move_settlement(
    session: Session,
    microplan_id: str,
    actor: Actor,
    *,
    location_id: str,
    served_by_id: str,
    reason: str,
    issue_id: str | None = None,
) -> None:
    """Another site delivers to this village. It stays in its health area."""
    reason = need_reason(reason)
    change = _Change(session, microplan_id)
    village = get_location(session, change.plan.id, location_id)
    if village.level is not LocationLevel.SETTLEMENT or village.served_by_id is None:
        raise InvalidInputError("only a village can be moved to another site")
    old = get_location(session, change.plan.id, village.served_by_id)
    new = _site(session, change.plan, served_by_id)
    if old.id == new.id:
        raise ConflictError(f"{new.name} already serves {village.name}")
    numbers = change.load([old.id, new.id])
    numbers.move_village(village.id, old.id, new.id)
    village.served_by_id, village.moved_by = new.id, actor.id
    session.flush()
    logged = record(
        session,
        change.plan.id,
        actor,
        "move_settlement",
        target_table="location",
        target_id=village.id,
        field="served_by_id",
        before=old.id,
        after=new.id,
        reason=reason,
        issue_id=issue_id,
        payload={"name": village.name, "from_site": old.name, "to_site": new.name},
    )
    change.finish(logged.seq)


def remove_place(session: Session, microplan_id: str, actor: Actor, *, location_id: str, reason: str) -> None:
    """Only what a user added: the files decide about the rest."""
    reason = need_reason(reason)
    change = _Change(session, microplan_id)
    place = get_location(session, change.plan.id, location_id)
    if place.added_by is None:
        raise ConflictError(f"{place.name} comes from a file; correct the file and upload it again")
    served = select(Location.id).where(Location.served_by_id == place.id).limit(1)
    if session.scalar(served) is not None:
        raise ConflictError(f"{place.name} still serves villages; move them to another site first")
    numbers = change.load([place.served_by_id or place.id])
    population = numbers.values[place.id].get(POPULATION)
    if place.served_by_id is not None:
        numbers.remove_village(place.id, place.served_by_id)
    else:
        del numbers.sites[place.id], numbers.values[place.id]
    logged = record(
        session,
        change.plan.id,
        actor,
        "remove_place",
        target_table="location",
        target_id=place.id,
        before=place.name,
        reason=reason,
        payload={
            "level": place.level.value,
            "population": population.final_value if population else None,
        },
    )
    session.delete(place)
    session.flush()  # its numbers go with it
    change.before.pop(place.id)
    change.finish(logged.seq)


# ---------------------------------------------------------------- shared
class _Change:
    """What every command here does around its own change."""

    def __init__(self, session: Session, microplan_id: str) -> None:
        self._session = session
        self.plan = lock_for_review(session, microplan_id)
        self.fields = PlanFields(plan_profile(session, self.plan))
        self.numbers = Numbers()
        self.before: dict[str, Values] = {}

    def load(self, site_ids: Collection[str]) -> Numbers:
        self.numbers = load_numbers(self._session, self.plan.id, site_ids)
        self.before = self.numbers.snapshot()
        return self.numbers

    def finish(self, after_seq: int, *, known: tuple[str, str] | None = None) -> None:
        """``known``: a (place, field) that the command has logged itself."""
        rates = RateBook.load(self._session, self.plan.id)
        self.numbers.calculate(self.fields, rates)
        changes: list[Change] = save_changes(self._session, self.plan.id, self.before, self.numbers.values)
        others = [c for c in changes if (c.location_id, c.field) != known]
        log_recalculated(self._session, self.plan.id, others, after_seq)
        check_numbers(self._session, self.plan.id, self.fields, rates)


def _health_area(session: Session, plan: Microplan, location_id: str) -> Location:
    area = get_location(session, plan.id, location_id)
    if area.level is not LocationLevel.HEALTH_AREA:
        raise InvalidInputError(f"{area.name} is not a health area")
    return area


def _site(session: Session, plan: Microplan, location_id: str) -> Location:
    site = get_location(session, plan.id, location_id)
    if site.level is not LocationLevel.SITE:
        raise InvalidInputError(f"{site.name} is not a site")
    return site


def _new_place(
    session: Session, area: Location, level: LocationLevel, new: NewSettlement | NewSite
) -> Location:
    name = " ".join(new.name.split())
    if not norm(name):
        raise InvalidInputError("the place needs a name")
    same = select(Location.name).where(Location.parent_id == area.id, Location.level == level)
    if any(norm(other) == norm(name) for other in session.scalars(same)):
        # A rebuild recognises places by health area and name.
        raise ConflictError(f"{area.name} already has {name!r}")
    place = Location(microplan_id=area.microplan_id, level=level, name=name, parent_id=area.id)
    if new.latitude is not None or new.longitude is not None:
        point = usable_point(new.latitude, new.longitude)
        if point is None:
            raise InvalidInputError("latitude and longitude do not make a point on the map")
        place.point, place.point_source = f"SRID=4326;POINT({point[1]} {point[0]})", PointSource.USER
    return place


def _check_code(session: Session, plan: Microplan, area: Location, code: str, hcm: Area | None) -> None:
    if hcm is None:
        raise ConflictError("a boundary code can only be checked with HCM")
    hcm.place(SETTLEMENT, code)
    if area.boundary_code and code not in hcm.settlements_under(area.boundary_code).nodes:
        raise InvalidInputError(f"{code!r} is not in {area.name}")
    taken = select(Location.name).where(Location.microplan_id == plan.id, Location.boundary_code == code)
    if (other := session.scalar(taken.limit(1))) is not None:
        raise ConflictError(f"{other} already has the boundary {code!r}")
