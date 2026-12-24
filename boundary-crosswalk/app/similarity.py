"""Which places of two trees are the same place, by how far their drawn shapes overlap.

Each pair of shapes is put on one H3 grid, which makes a matrix: a row per cell, a column per
shape, 1 where the cell is in the shape. The confidence is the rows with two 1s divided by
the rows with any (intersection over union). It is 1 for the same shape and 0 for no overlap,
and a small place inside a large one scores low, which a one-way share would not show.

The grid is chosen per pair, fine enough for the smaller places, because the cells the rest of
the service uses are about the size of a village.

One request may compare thousands of places, so what it holds and how long it runs are both
bounded: a pair keeps two counts and not its cells, the cells of a place are dropped when no
longer needed or when too many are held, and the request is refused, never cut short, when
it would compare too many pairs or run too long."""

from __future__ import annotations

import math
import time
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass

import h3

from app.errors import CrosswalkError
from app.geometry import (
    GeometryProblem,
    Position,
    Ring,
    Shape,
    box_cells,
    cells_of,
    centroid,
    fill_slots,
    read_shape,
)
from app.settings import Settings
from app.tree import Tree

BASIS_CODE = "same code"
BASIS_SHAPE = "shape overlap"
BASIS_DISTANCE = "distance only"
BANDS = ("same", "close", "weak")
_KM_PER_DEGREE = 111.195  # along a meridian, on a sphere of the earth's mean radius
_FINEST = 15
Box = tuple[float, float, float, float]  # south, west, north, east


@dataclass(frozen=True)
class Place:
    code: str
    shape: Shape
    box: Box
    area: float  # in square degrees: only ever compared between places that overlap
    centre: Position | None = None
    square_km: float = 0.0  # from the plane, narrowed by the latitude: close for a village


@dataclass(frozen=True)
class Pair:
    first: str
    second: str
    confidence: float
    basis: str
    resolution: int | None = None
    # Counts only. The cells themselves, thousands per pair, are made again for a picture.
    in_both: int = 0
    in_either: int = 0
    of_first: int = 0
    of_second: int = 0
    # Before rounding. A level is compared with this, so 0.79996 is not taken for 0.8.
    exact: float | None = None

    @property
    def level(self) -> float:
        return self.confidence if self.exact is None else self.exact

    def describe(self) -> dict:
        body = {
            "boundaryCode": self.first,
            "similarBoundaryCode": self.second,
            "confidence": self.confidence,
            "basis": self.basis,
        }
        if self.basis == BASIS_CODE:
            return body
        return {
            **body,
            "cellsInBoth": self.in_both,
            "cellsInEither": self.in_either,
            "cellResolution": self.resolution,
        }


class TooMuch(Exception):
    """The request is over a bound on work. The message says which, for the caller."""


class Budget:
    """The time one request may spend matching and the pairs it may compare, over all of
    its sides together."""

    def __init__(self, settings: Settings, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock, self._allowed = clock, settings.match_timeout_seconds
        self._deadline = clock() + self._allowed
        self._most, self.pairs = settings.match_max_pairs, 0

    def take(self, pairs: int) -> None:
        self.pairs += pairs
        if self.pairs > self._most:
            raise TooMuch(f"more than {self._most} pairs of places need comparing")

    def check(self) -> None:
        if self._clock() > self._deadline:
            raise TooMuch(f"matching these places takes more than {self._allowed:g} seconds")


class Held:
    """Cells of places, up to a total number of cells; the least recently used go first.
    Whatever is dropped is made again when asked for, so the total changes only the time."""

    def __init__(self, most: int, make: Callable[[Place, int], frozenset[str]]) -> None:
        self._most, self._make, self.total = most, make, 0
        self._kept: OrderedDict[tuple[str, int], frozenset[str]] = OrderedDict()

    def get(self, place: Place, resolution: int) -> frozenset[str]:
        key = (place.code, resolution)
        if key in self._kept:
            self._kept.move_to_end(key)
            return self._kept[key]
        cells = self._kept[key] = self._make(place, resolution)
        self.total += len(cells)
        while self.total > self._most and len(self._kept) > 1:
            _, dropped = self._kept.popitem(last=False)
            self.total -= len(dropped)
        return cells


def _ring_area(ring: Ring) -> float:
    return abs(sum(a[1] * b[0] - b[1] * a[0] for a, b in zip(ring, ring[1:], strict=False)) / 2)


def _place(code: str, shape: Shape) -> Place:
    if shape.point is not None:
        (latitude, longitude) = shape.point
        return Place(code, shape, (latitude, longitude, latitude, longitude), 0.0, shape.point)
    outers = [outer for outer, _ in shape.polygons]
    corners = [position for outer in outers for position in outer]
    latitudes, longitudes = [p[0] for p in corners], [p[1] for p in corners]
    area = sum(_ring_area(o) - sum(_ring_area(h) for h in holes) for o, holes in shape.polygons)
    # The middle of its parts, each weighed by its size. Holes are not taken out.
    sizes = [_ring_area(outer) for outer in outers]
    middles = [centroid(outer) for outer in outers]
    whole = sum(sizes) or 1.0
    centre = (
        sum(size * middle[0] for size, middle in zip(sizes, middles, strict=True)) / whole,
        sum(size * middle[1] for size, middle in zip(sizes, middles, strict=True)) / whole,
    )
    box = (min(latitudes), min(longitudes), max(latitudes), max(longitudes))
    square_km = area * _KM_PER_DEGREE**2 * math.cos(math.radians(centre[0]))
    return Place(code, shape, box, area, centre if sum(sizes) else middles[0], square_km)


def read_places(
    tree: Tree, codes: list[str], raws: dict[str, object], max_vertices: int
) -> tuple[dict[str, Place], dict[str, str]]:
    """The places that have a geometry, drawn or a point, and for every other code the reason
    it has none. A place's own polygon is its picture. Without one it is the polygons of its
    leaves, but only when all of them have one: part of a place would be scored as if it were
    the whole. A reason holds no coordinates."""

    def read(code: str) -> Shape | str:
        try:
            shape = read_shape(raws.get(code), max_vertices)
        except GeometryProblem as problem:
            return f"its geometry cannot be read: {problem}"
        except CrosswalkError as problem:  # too detailed: said as it is, the request goes on
            return problem.message
        return shape or "it has no geometry"

    places, reasons = {}, {}
    for code in codes:
        own = read(code)
        drawn = own.polygons if isinstance(own, Shape) else ()
        leaves = sorted(tree.leaves_of(code)) if tree.children.get(code) and not drawn else []
        if leaves:
            parts = [read(leaf) for leaf in leaves]
            missing = sum(1 for part in parts if isinstance(part, str) or not part.polygons)
            if not missing:
                drawn = tuple(polygon for part in parts for polygon in part.polygons)
            elif isinstance(own, str):
                own = f"{own}, and {missing} of the {len(parts)} places below it have no area"
        if drawn:
            place = _place(code, Shape(polygons=drawn))
            if place.area > 0:
                places[code] = place
            else:
                reasons[code] = "its drawn area is empty"
        elif isinstance(own, Shape):
            places[code] = _place(code, own)
        else:
            reasons[code] = own
    return places, reasons


def _resolution_for(places: tuple[Place, ...], settings: Settings) -> int:
    """The finest grid on which the shapes together stay within the number of cells aimed for."""
    rings = [outer for place in places for outer, _ in place.shape.polygons]
    for resolution in range(_FINEST, 0, -1):
        cells = sum(box_cells(ring, resolution) for ring in rings)
        room = sum(fill_slots(ring, resolution) for ring in rings)
        if cells <= settings.match_cells and room <= 4 * settings.geometry_max_cells:
            return resolution
    return 0


def _apart(a: Box, b: Box) -> bool:
    return a[2] <= b[0] or b[2] <= a[0] or a[3] <= b[1] or b[3] <= a[1]


def candidates(
    first: list[Place],
    second: list[Place],
    settings: Settings,
    budget: Budget,
    every: bool = False,
) -> list[list[Place]]:
    """For each place of the first side, the places of the second worth laying on a grid.
    Overlap can never exceed the smaller area over the larger, so most pairs are ruled out
    before any grid is made. The margin allows for the grid's rounding. `every` keeps them
    all, for places the caller named one by one. Raises TooMuch over the request's pairs."""
    least, found = 0.9 * settings.match_review_from, []
    for a in first:
        budget.check()
        near = [
            b
            for b in second
            if every
            or (min(a.area, b.area) / max(a.area, b.area) >= least and not _apart(a.box, b.box))
        ]
        budget.take(len(near))
        found.append(near)
    return found


def score_candidates(
    first: list[Place],
    found: list[list[Place]],
    settings: Settings,
    budget: Budget,
    zeros: bool = False,
) -> list[Pair]:
    """Every candidate pair that overlaps at all, best first; with `zeros`, also those that
    do not. Raises TooMuch when the time runs out."""

    def cells(place: Place, resolution: int) -> frozenset[str]:
        return cells_of(place.shape, resolution, settings.geometry_max_cells).cells

    held = Held(settings.match_cells_held, cells)
    scored = []
    for a, near in zip(first, found, strict=True):
        own: dict[int, frozenset[str]] = {}  # this place's cells, gone with the loop's next turn
        for b in near:
            budget.check()
            if _apart(a.box, b.box):  # no grid is needed to know they share nothing
                scored.append(Pair(a.code, b.code, 0.0, BASIS_SHAPE, exact=0.0))
                continue
            resolution = _resolution_for((a, b), settings)
            if resolution not in own:
                own[resolution] = cells(a, resolution)
            in_a, in_b = own[resolution], held.get(b, resolution)
            both = len(in_a & in_b)
            counts = (resolution, both, len(in_a) + len(in_b) - both, len(in_a), len(in_b))
            exact = both / counts[2]
            scored.append(Pair(a.code, b.code, round(exact, 4), BASIS_SHAPE, *counts, exact))
    kept = [pair for pair in scored if zeros or pair.in_both]
    return sorted(kept, key=lambda p: (-p.confidence, p.first, p.second))


def score_pairs(
    first: list[Place], second: list[Place], settings: Settings, budget: Budget | None = None
) -> list[Pair]:
    """Every pair of two sides that overlaps, best first. Raises TooMuch before any grid is
    made when there are too many pairs, and when the time runs out."""
    budget = budget or Budget(settings)
    return score_candidates(first, candidates(first, second, settings, budget), settings, budget)


def band(level: float, settings: Settings) -> str:
    """A label for a confidence. Nothing is held back for its band."""
    if level >= settings.match_same_from:
        return BANDS[0]
    return BANDS[1] if level >= settings.match_review_from else BANDS[2]


def best_for_both(pairs: list[Pair]) -> set[tuple[str, str]]:
    """The pairs in which each place is the other's best and no other pair ties with it."""
    top: dict[tuple[int, str], list[float]] = {}
    for pair in pairs:
        for key in ((0, pair.first), (1, pair.second)):
            top.setdefault(key, []).append(pair.confidence)
    return {
        (pair.first, pair.second)
        for pair in pairs
        if pair.confidence > 0
        and all(
            max(top[key]) == pair.confidence and top[key].count(pair.confidence) == 1
            for key in ((0, pair.first), (1, pair.second))
        )
    }


def distance_metres(first: Place, second: Place) -> float | None:
    """Between the two centres, along the great circle."""
    if first.centre is None or second.centre is None:
        return None
    return round(h3.great_circle_distance(first.centre, second.centre, unit="m"), 1)


def together(places: list[Place], settings: Settings) -> tuple[int, int, int]:
    """Several shapes on one grid: its resolution, the cells in all of them and in any."""
    resolution = _resolution_for(tuple(places), settings)
    sets = [cells_of(p.shape, resolution, settings.geometry_max_cells).cells for p in places]
    return resolution, len(frozenset.intersection(*sets)), len(frozenset.union(*sets))


def choose(pairs: list[Pair], same_from: float) -> tuple[list[Pair], list[tuple[Pair, str]]]:
    """One partner per place, the best first; every other pair is for a person to look at.
    Two equally good partners are never decided here."""
    best: dict[tuple[int, str], list[Pair]] = {}
    for pair in pairs:
        for key in ((0, pair.first), (1, pair.second)):
            best.setdefault(key, []).append(pair)
    matched, review, taken = [], [], set()
    for pair in pairs:
        keys = {(0, pair.first), (1, pair.second)}
        rivals = [p for key in keys for p in best[key] if p is not pair]
        if pair.level < same_from:
            review.append((pair, "the overlap is too small to be sure"))
        elif any(p.confidence == pair.confidence for p in rivals):
            review.append((pair, "another place fits equally well"))
        elif keys & taken:
            review.append((pair, "one of the two is already matched to a better fit"))
        else:
            matched.append(pair)
            taken |= keys
    return matched, review


def picture(pair: Pair, places: tuple[Place, Place], settings: Settings) -> list[str]:
    """The two shapes laid over each other, north at the top, one character per square:
    0 neither, 1 only the first, 2 only the second, 3 both. For looking at; the confidence is
    counted on the grid itself. The cells of the two are made again here, for this pair only."""
    in_first, in_second = (
        cells_of(place.shape, pair.resolution, settings.geometry_max_cells).cells
        for place in places
    )
    width = settings.match_picture_width
    (a, b) = (place.box for place in places)
    south, west, north, east = min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3])
    step = max(north - south, east - west) / width
    rows = max(1, round((north - south) / step))
    columns = max(1, round((east - west) / step))
    drawn = []
    for row in range(rows):
        latitude = north - (row + 0.5) * step
        cells = (
            h3.latlng_to_cell(latitude, west + (column + 0.5) * step, pair.resolution)
            for column in range(columns)
        )
        drawn.append("".join(str((c in in_first) + 2 * (c in in_second)) for c in cells))
    return drawn
