"""Boundary geometry as H3 cells.

GeoJSON gives positions as longitude, latitude; everything here is latitude, longitude once
read. A geometry that cannot be read is a problem to report, never an error: the boundary
then counts as having no geometry."""

from __future__ import annotations

import json
import math
from dataclasses import dataclass

import h3

from app.errors import invalid

Position = tuple[float, float]  # latitude, longitude
Ring = tuple[Position, ...]
POINT_ONLY = "point only"
POINT_RADIUS = "point with radius"
CENTROID_CELL = "centroid cell"


class GeometryProblem(ValueError):
    """Why a geometry was not used. The text is safe to return: it holds no coordinates."""


@dataclass(frozen=True)
class Shape:
    polygons: tuple[tuple[Ring, tuple[Ring, ...]], ...] = ()  # (outer ring, holes)
    point: Position | None = None


@dataclass(frozen=True)
class Placed:
    cells: frozenset[str]
    label: str | None = None  # how a point or a very small polygon was placed


def _position(raw: object) -> Position:
    if not isinstance(raw, (list, tuple)) or len(raw) < 2:
        raise GeometryProblem("a position is not a pair of numbers")
    longitude, latitude = raw[0], raw[1]
    numbers = all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in raw[:2])
    if not numbers or not all(math.isfinite(v) for v in (longitude, latitude)):
        raise GeometryProblem("a position is not a pair of numbers")
    if not (-90 <= latitude <= 90 and -180 <= longitude <= 180):
        raise GeometryProblem("coordinates are out of range")
    return (float(latitude), float(longitude))


def _ring(raw: object) -> Ring:
    if not isinstance(raw, list) or len(raw) < 4:
        raise GeometryProblem("a ring has fewer than four positions")
    ring = tuple(_position(position) for position in raw)
    if ring[0] != ring[-1]:
        raise GeometryProblem("a ring is not closed")
    return ring


def _polygon(raw: object) -> tuple[Ring, tuple[Ring, ...]]:
    if not isinstance(raw, list) or not raw:
        raise GeometryProblem("a polygon has no rings")
    rings = [_ring(ring) for ring in raw]
    return rings[0], tuple(rings[1:])


def read_shape(raw: object, max_vertices: int) -> Shape | None:
    """A GeoJSON Point, Polygon or MultiPolygon, given as an object or as a JSON string.
    None when there is no geometry. Raises GeometryProblem for anything else."""
    if raw is None or raw == "":
        return None
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except ValueError:
            raise GeometryProblem("geometry is text that is not JSON") from None
    if not isinstance(raw, dict):
        raise GeometryProblem("geometry is not an object")
    kind, coordinates = raw.get("type"), raw.get("coordinates")
    if kind == "Point":
        return Shape(point=_position(coordinates))
    if kind == "Polygon":
        shape = Shape(polygons=(_polygon(coordinates),))
    elif kind == "MultiPolygon":
        if not isinstance(coordinates, list) or not coordinates:
            raise GeometryProblem("a multipolygon has no polygons")
        shape = Shape(polygons=tuple(_polygon(polygon) for polygon in coordinates))
    else:
        raise GeometryProblem(f"geometry type {str(kind)[:40]} is not read")
    vertices = sum(len(outer) + sum(len(h) for h in holes) for outer, holes in shape.polygons)
    if vertices > max_vertices:
        raise invalid(
            f"a boundary polygon has {vertices} positions; at most {max_vertices} are read"
        )
    return shape


def centroid(ring: Ring) -> Position:
    """Area-weighted centre of a ring on the plane; the mean of its corners if it is flat."""
    area = latitude = longitude = 0.0
    for (lat1, lon1), (lat2, lon2) in zip(ring, ring[1:], strict=False):
        cross = lon1 * lat2 - lon2 * lat1
        area += cross
        latitude += (lat1 + lat2) * cross
        longitude += (lon1 + lon2) * cross
    if abs(area) < 1e-18:
        corners = ring[:-1]
        return (
            sum(p[0] for p in corners) / len(corners),
            sum(p[1] for p in corners) / len(corners),
        )
    return (latitude / (3 * area), longitude / (3 * area))


def _too_many(what: str, max_cells: int) -> None:
    raise invalid(f"{what} would cover more than {max_cells} cells; ask about a smaller area")


def _polygon_cells(outer: Ring, holes: tuple[Ring, ...], resolution: int, max_cells: int) -> set:
    # A rough count from the bounding box first, so a country-sized polygon is refused
    # before it is filled rather than after it has used the memory.
    latitudes, longitudes = [p[0] for p in outer], [p[1] for p in outer]
    height = (max(latitudes) - min(latitudes)) * 111.32
    width = (
        (max(longitudes) - min(longitudes))
        * 111.32
        * math.cos(math.radians(sum(latitudes) / len(latitudes)))
    )
    if height * width / h3.average_hexagon_area(resolution, unit="km^2") > 2 * max_cells:
        _too_many("a boundary polygon", max_cells)
    return set(
        h3.polygon_to_cells(h3.LatLngPoly(list(outer), *(list(h) for h in holes)), resolution)
    )


def cells_of(
    shape: Shape, resolution: int, max_cells: int, radius_metres: float | None = None
) -> Placed:
    """The cells of a shape. A cell belongs to a polygon when its centre is inside it."""
    if shape.point is not None:
        home = h3.latlng_to_cell(*shape.point, resolution)
        if not radius_metres:
            return Placed(frozenset({home}), POINT_ONLY)
        spacing = h3.average_hexagon_edge_length(resolution, unit="m") * math.sqrt(3)
        rings = int(radius_metres / spacing) + 1
        if 3 * rings * (rings + 1) + 1 > 4 * max_cells:
            _too_many("a point with this radius", max_cells)
        near = {
            cell
            for cell in h3.grid_disk(home, rings)
            if h3.great_circle_distance(h3.cell_to_latlng(cell), shape.point, unit="m")
            <= radius_metres
        }
        if len(near) > max_cells:
            _too_many("a point with this radius", max_cells)
        return Placed(frozenset(near | {home}), POINT_RADIUS)
    cells: set[str] = set()
    for outer, holes in shape.polygons:
        cells |= _polygon_cells(outer, holes, resolution, max_cells)
        if len(cells) > max_cells:
            _too_many("a boundary polygon", max_cells)
    if cells:
        return Placed(frozenset(cells))
    # Too small to hold any cell centre: the cell its middle falls in stands for it.
    middle = centroid(shape.polygons[0][0])
    return Placed(frozenset({h3.latlng_to_cell(*middle, resolution)}), CENTROID_CELL)


def _in_ring(ring: Ring, latitude: float, longitude: float) -> bool | None:
    """True inside, False outside, None on the edge. Plain ray casting on the plane."""
    inside = False
    for (lat1, lon1), (lat2, lon2) in zip(ring, ring[1:], strict=False):
        cross = (lon2 - lon1) * (latitude - lat1) - (lat2 - lat1) * (longitude - lon1)
        between = min(lat1, lat2) <= latitude <= max(lat1, lat2) and (
            min(lon1, lon2) <= longitude <= max(lon1, lon2)
        )
        if abs(cross) < 1e-12 and between:
            return None
        if (lat1 > latitude) != (lat2 > latitude):
            meets = lon1 + (latitude - lat1) * (lon2 - lon1) / (lat2 - lat1)
            if longitude < meets:
                inside = not inside
    return inside


def contains(shape: Shape, latitude: float, longitude: float) -> bool:
    """Whether a position is in a shape's polygons: inside an outer ring and in none of its
    holes. A position on an edge counts as inside, on the edge of a hole too. A point shape
    contains nothing: it has no extent."""
    for outer, holes in shape.polygons:
        if _in_ring(outer, latitude, longitude) is False:
            continue
        if not any(_in_ring(hole, latitude, longitude) is True for hole in holes):
            return True
    return False
