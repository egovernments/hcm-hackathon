"""Distances in metres, for many points at once.

A district is small enough to be flat: 100 km north or south of its middle, a distance is off by less than
half a percent in the tropics.
"""

from __future__ import annotations

from collections.abc import Sequence
from math import cos, radians

import numpy as np
from numpy.typing import NDArray

Metres = NDArray[np.float64]  # one row per point: east, north. Not a number: no position
Index = NDArray[np.int64]
Position = tuple[float, float]  # latitude, longitude

NOBODY = -1


class FlatMap:
    def __init__(self, latitude: float) -> None:
        """``latitude``: about the middle of the district."""
        # The length of one degree on the WGS 84 ellipsoid. A round earth is 0.6% off near the equator.
        angle = radians(latitude)
        east = 111_412.84 * cos(angle) - 93.5 * cos(3 * angle)
        north = 111_132.92 - 559.82 * cos(2 * angle) + 1.175 * cos(4 * angle)
        self._scale = np.array([max(east, 1000), north])

    def metres(self, points: Sequence[Position | None] | NDArray[np.float64]) -> Metres:
        nowhere = (np.nan, np.nan)
        table = np.array([p or nowhere for p in points] if isinstance(points, Sequence) else points, float)
        flat: Metres = table.reshape(-1, 2)[:, ::-1] * self._scale
        return flat

    def position(self, metres: Metres) -> Position:
        longitude, latitude = metres / self._scale
        return float(latitude), float(longitude)


def nearest(points: Metres, places: Metres, within: float) -> Index:
    """For each point the number of the nearest place, or NOBODY. The first place wins a tie."""
    found = np.full(len(points), NOBODY, dtype=np.int64)
    closest = np.full(len(points), np.inf)
    order = np.argsort(points[:, 0], kind="stable")
    east = points[order, 0]
    for number, place in enumerate(places):
        if np.isnan(place[0]):
            continue
        # Only the strip around the place: far quicker than comparing every point with every place.
        first, stop = np.searchsorted(east, [place[0] - within, place[0] + within], side="left")
        near = order[first : stop + 1]
        distance = np.hypot(*(points[near] - place).T)
        closer = (distance <= within) & (distance < closest[near])
        closest[near[closer]] = distance[closer]
        found[near[closer]] = number
    return found
