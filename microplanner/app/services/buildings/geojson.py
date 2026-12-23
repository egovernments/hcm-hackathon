"""Read the outlines of boundaries from a GeoJSON file (docs/database.md, Ch 10.9).

Everything is checked here, so the database only ever gets shapes it can store.
"""

from __future__ import annotations

import json
from collections import Counter, defaultdict
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from math import isfinite
from typing import Any

from app.core.errors import InvalidInputError
from app.utils.text import words

Ring = list[tuple[float, float]]  # longitude, latitude; the first and the last are the same
Polygon = list[Ring]  # the outline, then the holes

EXTENSIONS = (".geojson", ".json")
CODE_NAMES = {"boundarycode", "hcmcode", "code"}  # in small letters, without signs
CODE_MAX = 64
NO_CODE = "without_a_code"
NOT_AN_AREA = "not_an_area"  # a point or a line
BROKEN = "broken_shape"


@dataclass(frozen=True)
class Shapes:
    by_code: dict[str, list[Polygon]]  # a village can have more than one part, also as separate features
    skipped: dict[str, int]


def read_shapes(name: str, data: bytes) -> Shapes:
    if not name.lower().endswith(EXTENSIONS):
        raise InvalidInputError("the shapes must be a GeoJSON file (.geojson or .json)")
    shapes = usable_shapes(_features(data))
    if not shapes.by_code:
        why = ", ".join(f"{n} {reason.replace('_', ' ')}" for reason, n in shapes.skipped.items())
        raise InvalidInputError(
            "no shape of this file can be used"
            + (f": {why}" if why else "")
            + '. Each feature needs its HCM code as the property "boundary_code"'
        )
    return shapes


def usable_shapes(features: Iterable[Mapping[str, Any]]) -> Shapes:
    by_code: dict[str, list[Polygon]] = defaultdict(list)
    skipped: Counter[str] = Counter()
    for feature in features:
        code = _code(feature.get("properties"))
        geometry = feature.get("geometry")
        geometry = geometry if isinstance(geometry, Mapping) else {}
        kind = geometry.get("type")
        if code is None:
            skipped[NO_CODE] += 1
        elif kind not in ("Polygon", "MultiPolygon"):
            skipped[NOT_AN_AREA] += 1
        else:
            parts = geometry.get("coordinates")
            try:
                by_code[code] += [_polygon(p) for p in ([parts] if kind == "Polygon" else _list(parts))]
            except _BrokenError:
                skipped[BROKEN] += 1
    return Shapes({code: polygons for code, polygons in by_code.items() if polygons}, dict(skipped))


class _BrokenError(Exception):
    """This one shape can't be used; the others can."""


def _features(data: bytes) -> list[Mapping[str, Any]]:
    try:
        content = json.loads(data)
    except (ValueError, RecursionError) as exc:
        raise InvalidInputError("the file is not GeoJSON") from exc
    features = content.get("features") if isinstance(content, Mapping) else None
    if not isinstance(features, list):
        raise InvalidInputError("the file is not a GeoJSON FeatureCollection")
    return [f for f in features if isinstance(f, Mapping)]


def _code(properties: Any) -> str | None:
    if not isinstance(properties, Mapping):
        return None
    found = {
        str(value).strip()
        for key, value in properties.items()
        if words(key).replace(" ", "") in CODE_NAMES and isinstance(value, str | int)
    }
    if len(found) != 1:  # none, or two that say something else
        return None
    code = found.pop()
    return code if 0 < len(code) <= CODE_MAX and code.isprintable() else None


def _polygon(rings: Any) -> Polygon:
    polygon = [_ring(ring) for ring in _list(rings)]
    if not polygon:
        raise _BrokenError
    return polygon


def _ring(points: Any) -> Ring:
    ring = [_point(p) for p in _list(points)]
    if ring and ring[0] != ring[-1]:
        ring.append(ring[0])  # some tools leave the last point out
    if len(ring) < 4:
        raise _BrokenError
    return ring


def _point(point: Any) -> tuple[float, float]:
    match point:
        case [int() | float() as longitude, int() | float() as latitude, *_] if not isinstance(
            longitude, bool
        ) and not isinstance(latitude, bool):
            if abs(longitude) > 180 or abs(latitude) > 90:
                # Metres, not degrees. All other shapes of the file will be the same.
                raise InvalidInputError("the shapes must be in latitude and longitude (WGS 84)")
            if not (isfinite(longitude) and isfinite(latitude)):
                raise _BrokenError
            return float(longitude), float(latitude)
    raise _BrokenError


def _list(value: Any) -> list[Any]:
    if not isinstance(value, list):
        raise _BrokenError
    return value
