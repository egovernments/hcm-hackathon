"""Where the places of a match lie, for a page to draw them: every side in one square frame,
so the same ground is at the same spot on each side's picture.

Positions are shares of that frame, from 0 to 1 with x to the east and y to the south, and
never coordinates. It is a diagram: outlines are thinned and holes are left out."""

from __future__ import annotations

import math
from typing import TYPE_CHECKING

from app.settings import Settings

if TYPE_CHECKING:
    from app.matching import Side

_RING_POINTS = 48  # the most positions kept of one outline


def _thinned(ring: tuple) -> list:
    step = max(1, math.ceil((len(ring) - 1) / _RING_POINTS))
    kept = list(ring[:-1:step])
    return [*kept, kept[0]]


def layout(sides: list[Side], settings: Settings) -> dict:
    drawn = [[p for p in side.places.values() if p.centre is not None] for side in sides]
    count = sum(len(places) for places in drawn)
    if count > settings.match_layout_max_places:
        most = settings.match_layout_max_places
        return {"leftOut": f"{count} places have a geometry and at most {most} are laid out"}
    corners = [p.centre for places in drawn for p in places]
    corners += [
        c for places in drawn for p in places for outer, _ in p.shape.polygons for c in outer
    ]
    if not corners:
        return {"sides": []}
    south, north = min(c[0] for c in corners), max(c[0] for c in corners)
    west, east = min(c[1] for c in corners), max(c[1] for c in corners)
    narrow = math.cos(math.radians((south + north) / 2))  # a degree east is shorter than one north
    height, width = north - south, (east - west) * narrow
    span = max(height, width) or 1.0
    left, top = (1 - width / span) / 2, (1 - height / span) / 2  # the shorter way is centred

    def spot(position: tuple[float, float]) -> list[float]:
        latitude, longitude = position
        x = left + (longitude - west) * narrow / span
        return [round(x, 4), round(top + (north - latitude) / span, 4)]

    return {
        "frameIs": "one square for every side: x to the east, y to the south, from 0 to 1",
        "sides": [
            {
                "side": side.index,
                "hierarchyType": side.type,
                "places": [
                    {
                        "boundaryCode": place.code,
                        "centre": spot(place.centre),
                        "outline": [
                            [spot(c) for c in _thinned(outer)] for outer, _ in place.shape.polygons
                        ],
                    }
                    for place in places
                ],
            }
            for side, places in zip(sides, drawn, strict=True)
        ],
    }
