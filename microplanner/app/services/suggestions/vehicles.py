"""Would another vehicle need far fewer trips? Rules decide, not the AI (docs/database.md, Ch 11)."""

from __future__ import annotations

import math
from collections.abc import Mapping


def better_vehicle(
    bales: float, mode: str, trips: float, capacities: Mapping[str, float | None], *, min_trips_saved: float
) -> tuple[str, int] | None:
    """The vehicle with the fewest trips, and that number; None if no one saves enough.

    ``capacities``: bales per trip of every vehicle that may be proposed.
    """
    best: tuple[str, int] | None = None
    for vehicle, capacity in capacities.items():
        if vehicle == mode or not capacity:
            continue
        needed = math.ceil(bales / capacity)
        if trips - needed >= min_trips_saved and (best is None or needed < best[1]):
            best = (vehicle, needed)
    return best
