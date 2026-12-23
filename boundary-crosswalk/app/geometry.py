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


def box_cells(outer: Ring, resolution: int) -> float:
    """About how many cells the box around a ring holds, never fewer than the ring itself
    can. The box is measured where it is widest: at the latitude in its range nearest the
    equator, or at the equator if the range spans it. Where the corners of the ring sit
    inside the box cannot make this smaller."""
    latitudes, longitudes = [p[0] for p in outer], [p[1] for p in outer]
    south, north = min(latitudes), max(latitudes)
    widest = 0.0 if south <= 0 <= north else min(abs(south), abs(north))
    height = (north - south) * 111.32
    width = (max(longitudes) - min(longitudes)) * 111.32 * math.cos(math.radians(widest))
    return height * width / h3.average_hexagon_area(resolution, unit="km^2")


def fill_slots(outer: Ring, resolution: int) -> float:
    """About how much room the fill sets aside for a ring, in cells. The fill sizes its
    working space from the box's diagonal, not its area, so a box that is very long and very
    thin costs far more than the few cells it holds. This follows that sizing: the diagonal
    squared, divided by the box's proportions (at most 3) and by a small cell's area."""
    latitudes, longitudes = [p[0] for p in outer], [p[1] for p in outer]
    south, north, west, east = min(latitudes), max(latitudes), min(longitudes), max(longitudes)
    diagonal = h3.great_circle_distance((south, west), (north, east), unit="km")
    widest = 0.0 if south <= 0 <= north else min(abs(south), abs(north))
    sides = sorted(
        ((north - south) * 111.32, (east - west) * 111.32 * math.cos(math.radians(widest)))
    )
    proportion = min(3.0, sides[1] / sides[0]) if sides[0] > 0 else 3.0
    small_cell = h3.average_hexagon_area(resolution, unit="km^2") / 2
    return diagonal**2 / proportion / small_cell


def _fill(outer: Ring, holes: tuple[Ring, ...], resolution: int) -> set:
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
    # An estimate from each part's box is checked before the part is filled, and the
    # estimates are added up, so neither one country-sized polygon nor many parts that are
    # each within the allowance can use the memory before being refused. A box can hold up
    # to twice the cells of a shape that is still within the allowance, hence the factor.
    # The room the fill itself sets aside is bounded the same way: a long thin box holds
    # few cells but makes the fill reserve space for its whole diagonal.
    cells: set[str] = set()
    estimated = reserved = 0.0
    for outer, holes in shape.polygons:
        estimated += box_cells(outer, resolution)
        reserved += fill_slots(outer, resolution)
        if estimated > 2 * max_cells or reserved > 8 * max_cells:
            _too_many("a boundary polygon", max_cells)
        cells |= _fill(outer, holes, resolution)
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


def outlines(body: object) -> dict[str, list[list[float]]]:
    """The outline of every H3 cell an answer already lists, as [latitude, longitude] corners.

    It adds nothing to what the answer releases: a cell's outline follows from its id, and
    only cells that are listed are drawn. Cells that were left out, for a cap or for being
    below the minimum count, have no outline here either."""
    cells: set[str] = set()
    todo = [body]
    while todo:
        part = todo.pop()
        if isinstance(part, dict):
            listed = part.get("atoms")
            if isinstance(listed, list):
                cells.update(atom for atom in listed if isinstance(atom, str))
            todo.extend(part.values())
        elif isinstance(part, list):
            todo.extend(part)
    return {
        cell: [
            [round(latitude, 5), round(longitude, 5)]
            for latitude, longitude in h3.cell_to_boundary(cell)
        ]
        for cell in sorted(cells)
        if h3.is_valid_cell(cell)
    }
