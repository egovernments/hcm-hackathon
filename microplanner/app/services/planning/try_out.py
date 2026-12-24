"""Try it out: the plan with other rates, calculated in memory (docs/L9_master_data_and_cost.md, §6).

Nothing is written, nothing is locked, nothing is logged: a scenario lives in the browser only. Applying one
(:func:`apply_changes`) is the only moment anything is stored: as rate changes in the history (Ch 12).
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.db.models import Location, Microplan, MicroplanStatus, PlanAssumption
from app.core.errors import ConflictError
from app.domain.actor import Actor
from app.services.calculation.numbers import Values
from app.services.mapping.sheets import plan_profile
from app.services.master_data import get_master_data
from app.services.planning.commands import apply_rates, check_rate_changes
from app.services.planning.fields import PlanFields
from app.services.planning.queries import plan_view
from app.services.planning.rates import RateBook, RateChange, rate_rows
from app.services.planning.store import Numbers, load_numbers
from app.services.planning.story import TotalChange, total_changes

MAX_CHANGES = 300
SITES_SHOWN = 50
SITE_LEVEL = "delivery_point"  # the template's word for a site, in ``measures``
ORDER_BY = "total_cost"  # sites whose total cost changes most come first


@dataclass(frozen=True)
class AreaChange:
    location_id: str
    name: str
    totals: list[TotalChange]


@dataclass(frozen=True)
class FieldChange:
    field: str
    before: Any
    after: Any


@dataclass(frozen=True)
class SiteChange:
    location_id: str
    name: str
    health_area_id: str | None
    changes: list[FieldChange]


@dataclass(frozen=True)
class Tried:
    totals: list[TotalChange]  # the whole plan
    areas: list[AreaChange]  # only health areas that change
    sites: list[SiteChange]  # only sites that change, the biggest change of total cost first
    currency: str | None  # what the unit ``money`` means; empty: the plan has no master data


def try_rates(session: Session, plan: Microplan, changes: Sequence[RateChange]) -> Tried:
    """The plan's numbers with these rates instead. Facts and numbers a user set stay as they are."""
    _check_built(plan)
    check_rate_changes(session, plan.id, changes)
    fields = PlanFields(plan_profile(session, plan))
    numbers = load_numbers(session, plan.id)
    before = numbers.snapshot()
    rows = rate_rows(session, plan.id)
    numbers.calculate(fields, RateBook(rows).with_changes(_back_to_default(changes, rows)))
    measures = [m for m in fields.profile.measures if m.get("total", True)]
    old, new = _by_area(numbers, before, measures), _by_area(numbers, numbers.values, measures)
    names = _names(session, plan.id)
    areas = [
        AreaChange(area, names.get(area, area), _totals(measures, old[area], new[area]))
        for area in sorted(old.keys() | new.keys(), key=lambda a: (names.get(a, a), a))
        if old[area] != new[area]
    ]
    return Tried(
        totals=_totals(measures, _summed(old.values()), _summed(new.values())),
        areas=areas,
        sites=_sites(numbers, before, names, [m["field"] for m in fields.profile.measures]),
        currency=currency_of(session, plan),
    )


def currency_of(session: Session, plan: Microplan) -> str | None:
    """What the unit ``money`` means in this plan; None: it has no master data."""
    return get_master_data(session, plan.master_data_id).currency if plan.master_data_id else None


def apply_changes(
    session: Session, plan: Microplan, actor: Actor, changes: Sequence[RateChange], *, reason: str
) -> list[TotalChange]:
    """Store what was tried out: the totals before and after."""
    _check_built(plan)
    before = plan_view(session, plan).totals
    apply_rates(session, plan.id, actor, changes, reason=reason)
    return total_changes(before, plan_view(session, plan).totals)


def _back_to_default(changes: Sequence[RateChange], rows: Sequence[PlanAssumption]) -> list[RateChange]:
    """None for the whole plan is the rate's default; for a health area, refused like the change would be."""
    default = {r.key: r.default_value for r in rows if r.location_id is None}
    own = {(r.key, r.location_id) for r in rows if r.location_id is not None}
    for change in changes:
        if (
            change.value is None
            and change.location_id is not None
            and (change.key, change.location_id) not in own
        ):
            raise ConflictError(f"this health area has no {change.key} of its own")
    return [
        RateChange(c.key, None, default[c.key]) if c.value is None and c.location_id is None else c
        for c in changes
    ]


def _check_built(plan: Microplan) -> None:
    """Like a change of a rate, which recalculates only a built plan."""
    if plan.status is not MicroplanStatus.ISSUE_REVIEW:
        raise ConflictError(
            f"rates can be tried out only while the plan is reviewed; it is {plan.status.value}"
        )


def _by_area(
    numbers: Numbers, values: dict[str, Values], measures: list[dict[str, Any]]
) -> defaultdict[str, dict[str, float]]:
    """Like :func:`~app.services.planning.queries.plan_view`: villages or sites, as the template says."""
    of_site = [m["field"] for m in measures if m["level"] == SITE_LEVEL]
    of_village = [m["field"] for m in measures if m["level"] != SITE_LEVEL]
    sums: defaultdict[str, dict[str, float]] = defaultdict(dict)
    for site_id, area_id in numbers.sites.items():
        if area_id is not None:
            _add(sums[area_id], values.get(site_id, {}), of_site)
        for village_id, village_area in numbers.villages[site_id].items():
            if village_area is not None:
                _add(sums[village_area], values.get(village_id, {}), of_village)
    return sums


def _add(into: dict[str, float], values: Values, wanted: list[str]) -> None:
    for name in wanted:
        if (number := _number(values, name)) is not None:
            into[name] = into.get(name, 0) + number


def _number(values: Values, name: str) -> float | None:
    value = values.get(name)
    final = None if value is None else value.final_value
    return final if isinstance(final, int | float) and not isinstance(final, bool) else None


def _summed(areas: Iterable[dict[str, float]]) -> dict[str, float]:
    total: dict[str, float] = {}
    for sums in areas:
        for name, number in sums.items():
            total[name] = total.get(name, 0) + number
    return total


def _totals(
    measures: list[dict[str, Any]], old: dict[str, float], new: dict[str, float]
) -> list[TotalChange]:
    return [
        TotalChange(m["field"], m["label"], m.get("unit"), old.get(m["field"], 0), new.get(m["field"], 0))
        for m in measures
    ]


def _sites(
    numbers: Numbers, before: dict[str, Values], names: dict[str, str], order: list[str]
) -> list[SiteChange]:
    position = {name: n for n, name in enumerate(order)}
    found = []
    for site_id, area_id in numbers.sites.items():
        old, new = before.get(site_id, {}), numbers.values.get(site_id, {})
        changes = [
            FieldChange(name, _final(old, name), _final(new, name))
            for name in sorted(old.keys() | new.keys(), key=lambda f: (position.get(f, len(order)), f))
            if _final(old, name) != _final(new, name)
        ]
        if changes:
            found.append(SiteChange(site_id, names.get(site_id, site_id), area_id, changes))

    def biggest(site: SiteChange) -> tuple[float, str]:
        cost = next((c for c in site.changes if c.field == ORDER_BY), None)
        moved = abs((cost.after or 0) - (cost.before or 0)) if cost else 0
        return -moved, site.name

    return sorted(found, key=biggest)[:SITES_SHOWN]


def _final(values: Values, name: str) -> Any:
    value = values.get(name)
    return None if value is None else value.final_value


def _names(session: Session, microplan_id: str) -> dict[str, str]:
    stmt = select(Location.id, Location.name).where(Location.microplan_id == microplan_id)
    return {id_: name for id_, name in session.execute(stmt)}
