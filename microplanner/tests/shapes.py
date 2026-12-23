"""Invented outlines of boundaries as GeoJSON."""

from __future__ import annotations

import json
from math import cos, radians
from typing import Any

KM = 1 / 111.32  # degrees of latitude


def square(latitude: float, longitude: float, km: float) -> list[Any]:
    """The coordinates of a Polygon: a square with sides of this length around the point."""
    up, side = km / 2 * KM, km / 2 * KM / cos(radians(latitude))
    corners = [(-1, -1), (1, -1), (1, 1), (-1, 1), (-1, -1)]
    return [[[longitude + x * side, latitude + y * up] for x, y in corners]]


def feature(code: Any, coordinates: Any, kind: str = "Polygon", key: str = "boundary_code") -> dict[str, Any]:
    return {
        "type": "Feature",
        "properties": {key: code},
        "geometry": {"type": kind, "coordinates": coordinates},
    }


def geojson(*features: Any) -> bytes:
    return json.dumps({"type": "FeatureCollection", "features": list(features)}).encode()


def squares(**at: tuple[float, float, float]) -> bytes:
    """One square per code: ``TST_A_V1=(latitude, longitude, km)``."""
    return geojson(*(feature(code, square(*where)) for code, where in at.items()))
