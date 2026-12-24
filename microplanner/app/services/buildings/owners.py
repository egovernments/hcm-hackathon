"""Whose building is it? Every building gets exactly one owner and one status (docs/database.md, Ch 10.9).

All villages are looked at together. A building outside one village is only a gap if no other village, and no
boundary next to the plan, has it.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

import numpy as np
from numpy.typing import NDArray

from app.adapters.db.models import BuildingStatus
from app.core.config import get_settings
from app.services.buildings.flat import NOBODY, Index, Metres, nearest
from app.services.buildings.picture import Picture

OUTSIDE = -2


@dataclass(frozen=True)
class Owners:
    """For each building the number of its village; the missing ones count on after those of the plan."""

    number: Index  # or NOBODY, or OUTSIDE
    statuses: NDArray[Any]
    location_ids: NDArray[Any]


def find_owners(picture: Picture, *, radius_km: float, reach_km: Mapping[str, float]) -> Owners:
    """``radius_km``: how far a village goes that has no outline. ``reach_km``: by health area."""
    number = _by_outline(picture)
    # A village with an outline ends there; the others are a circle around their middle.
    circles = [None if v.code in picture.with_outline else v.at for v in picture.known]
    free = np.flatnonzero(number == NOBODY)
    number[free] = nearest(picture.roofs_at[free], picture.flat.metres(circles), radius_km * 1000)
    statuses, location_ids = _statuses(picture, number, reach_km)
    if share_on_map(picture) < get_settings().min_share_on_map:
        # They may well belong to one of the many villages nobody can place.
        statuses[number == NOBODY] = BuildingStatus.OWNER_UNKNOWN.value
    return Owners(number, statuses, location_ids)


def share_on_map(picture: Picture) -> float:
    """Of the people of the plan: how many live in a village whose place is known."""
    people = np.array([v.people for v in picture.villages])
    known = np.array([v.at is not None or v.code in picture.with_outline for v in picture.villages])
    return float(people[known].sum() / people.sum()) if people.sum() else 0.0


def find_middles(picture: Picture, owners: Owners) -> Metres:
    """Where the villages of the plan are: their position, else the middle of their buildings."""
    middles = picture.flat.metres([v.at for v in picture.villages])
    for number in np.flatnonzero(np.isnan(middles[:, 0])):
        roofs = picture.roofs_at[owners.number == number]
        if len(roofs):
            middles[number] = np.median(roofs, axis=0)
    return middles


def _by_outline(picture: Picture) -> Index:
    number_of: dict[str | None, int] = {}
    for number, village in enumerate(picture.known):
        number_of.setdefault(village.code, number)  # two places of the plan with one code: the first
    number_of[None] = OUTSIDE
    owner_of = {code: number_of[village] for code, village in picture.outlines.items()}
    return np.array([owner_of.get(c, NOBODY) if c else NOBODY for c in picture.roofs.shape_codes], np.int64)


def _statuses(
    picture: Picture, number: Index, reach_km: Mapping[str, float]
) -> tuple[NDArray[Any], NDArray[Any]]:
    statuses = np.full(len(number), BuildingStatus.GAP.value, dtype=object)
    statuses[number == OUTSIDE] = BuildingStatus.OUTSIDE_PLAN.value
    statuses[number >= len(picture.villages)] = BuildingStatus.NOT_IN_PLAN.value
    location_ids = np.full(len(number), None, dtype=object)
    in_plan = np.flatnonzero((number >= 0) & (number < len(picture.villages)))
    if not len(in_plan):
        return statuses, location_ids
    villages = picture.villages
    owner = number[in_plan]
    location_ids[in_plan] = np.array([v.id for v in villages], dtype=object)[owner]
    sites = picture.flat.metres([picture.sites[v.site_id].at for v in villages])
    reach = np.array([reach_km[v.area_id] for v in villages]) * 1000
    distance = np.hypot(*(picture.roofs_at[in_plan] - sites[owner]).T)
    statuses[in_plan] = np.select(
        [np.isnan(distance), distance <= reach[owner]],
        [BuildingStatus.SITE_UNKNOWN.value, BuildingStatus.COVERED.value],
        BuildingStatus.TOO_FAR.value,
    )
    return statuses, location_ids
