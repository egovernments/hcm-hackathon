"""Which vehicle could bring a site's stock, at what cost? Rules decide, not the AI (docs/database.md, Ch 11).

Pure: the site's numbers, the plan's rates and the template's formulas in, options out. Each option is
calculated with the site's own formulas (bales, access, depot distance, cost per km), so the numbers are the
ones the plan would get with that vehicle.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from app.adapters.db.models import Slot
from app.domain.master_data import MasterDataDef
from app.domain.profile import FormulaDef
from app.services.calculation.numbers import PlanValue, Values, calculate, formulas_after

MODE = "transport_mode"
TRIPS = "trips"
COST = "transport_cost"
ACCESS = "access"
VEHICLES = "vehicle"  # the table of the master data, and the first part of its rates
CAPACITY = "bales_per_trip"
# How an access reads in "not on a dirt road"; another value is written as it is, without underscores.
ROAD_WORDS = {
    "paved": "paved road",
    "dirt_road": "dirt road",
    "seasonal_only": "seasonal road",
    "no_road_footpath": "footpath",
}


@dataclass(frozen=True)
class VehicleOption:
    vehicle: str
    trips: float | None  # empty: the plan can't calculate it (no capacity for this vehicle)
    transport_cost: float | None  # empty: also for templates without costs
    allowed: bool  # can it use the site's access?
    reason: str | None  # why not
    is_current: bool


def vehicles_of(rates: Mapping[str, float]) -> list[str]:
    """Every vehicle the plan has a capacity for, in the order of its rates."""
    found = (key.split(".") for key in rates)
    return list(dict.fromkeys(p[1] for p in found if len(p) == 3 and p[0] == VEHICLES and p[2] == CAPACITY))


def roads_of(master: MasterDataDef | None) -> dict[str, list[str]]:
    """Vehicle -> the access it can use. Empty: nothing is known, every vehicle goes everywhere."""
    table = master.tables.get(VEHICLES) if master else None
    return dict(table.roads) if table else {}


def vehicle_options(
    site: Values,
    vehicles: Iterable[str],
    *,
    formulas: Sequence[FormulaDef],
    rates: Mapping[str, float],
    unit_of: Callable[[str], str | None],
    roads: Mapping[str, Sequence[str]],
) -> list[VehicleOption]:
    """The site with each vehicle, in the order given.

    ``formulas``: those of a site, in the template's order. ``rates``: those of the site's health area.
    """
    following = formulas_after(formulas, MODE)
    access, current = _final(site, ACCESS), _final(site, MODE)
    options = []
    for vehicle in vehicles:
        trips, cost = _with_vehicle(site, vehicle, following, rates, unit_of)
        allowed = _can_use(roads, vehicle, access)
        options.append(
            VehicleOption(
                vehicle=vehicle,
                trips=trips,
                transport_cost=cost,
                allowed=allowed,
                reason=None if allowed else f"not on a {_road_words(str(access))}",
                is_current=vehicle == current,
            )
        )
    return options


def ranked(options: Iterable[VehicleOption]) -> list[VehicleOption]:
    """Allowed first, then the cheapest; what can't be calculated last."""

    def order(o: VehicleOption) -> tuple[Any, ...]:
        cost, trips = o.transport_cost, o.trips
        return (not o.allowed, cost is None, cost or 0, trips is None, trips or 0, o.vehicle)

    return sorted(options, key=order)


def better_vehicle(
    options: Sequence[VehicleOption],
    trips: float,
    cost: float | None,
    *,
    min_trips_saved: float,
    min_cost_saved: float,
) -> VehicleOption | None:
    """The allowed vehicle to propose instead of the current one (``trips``, ``cost``), or None.

    With costs: the cheapest, if it is not dearer and saves ``min_trips_saved`` trips or ``min_cost_saved``.
    Without (a template without costs): the fewest trips, if that saves ``min_trips_saved``. On a tie the
    first in ``options``.
    """
    others = [o for o in options if o.allowed and not o.is_current and o.trips is not None]
    if not others:
        return None
    with_costs = cost is not None and all(o.transport_cost is not None for o in others)
    if not with_costs:
        best = min(others, key=lambda o: o.trips or 0)
        return best if trips - (best.trips or 0) >= min_trips_saved else None
    best = min(others, key=lambda o: (o.transport_cost or 0, o.trips or 0))
    saved = (cost or 0) - (best.transport_cost or 0)
    if saved < 0:
        return None
    return best if trips - (best.trips or 0) >= min_trips_saved or saved >= min_cost_saved else None


def _with_vehicle(
    site: Values,
    vehicle: str,
    following: Sequence[FormulaDef],
    rates: Mapping[str, float],
    unit_of: Callable[[str], str | None],
) -> tuple[float | None, float | None]:
    """Trips and transport cost of the site with this vehicle. What a user typed for those does not count."""
    outputs = {f.output for f in following}
    values = {name: value for name, value in site.items() if name not in outputs}
    values[MODE] = PlanValue(MODE, user_value=vehicle, chosen=Slot.USER)
    calculate(values, following, rates, unit_of)
    trips, cost = _final(values, TRIPS), _final(values, COST)
    return _number(trips), _number(cost)


def _final(values: Values, name: str) -> Any:
    value = values.get(name)
    return None if value is None else value.final_value


def _number(value: Any) -> float | None:
    return value if isinstance(value, int | float) and not isinstance(value, bool) else None


def _can_use(roads: Mapping[str, Sequence[str]], vehicle: str, access: Any) -> bool:
    """Unknown access, or nothing known about the vehicle: it can."""
    return access is None or vehicle not in roads or access in roads[vehicle]


def _road_words(access: str) -> str:
    return ROAD_WORDS.get(access, access.replace("_", " "))
