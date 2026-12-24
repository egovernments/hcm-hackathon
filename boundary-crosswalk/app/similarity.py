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

import time
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass

import h3

from app.geometry import GeometryProblem, Ring, Shape, box_cells, cells_of, fill_slots, read_shape
from app.settings import Settings
from app.tree import Tree

BASIS_CODE = "same code"
BASIS_SHAPE = "shape overlap"
_FINEST = 15
Box = tuple[float, float, float, float]  # south, west, north, east


@dataclass(frozen=True)
class Place:
    code: str
    shape: Shape
    box: Box
    area: float  # in square degrees: only ever compared between places that overlap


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
    """The time one request may spend matching."""

    def __init__(self, settings: Settings, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock, self._allowed = clock, settings.match_timeout_seconds
        self._deadline = clock() + self._allowed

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
    corners = [position for outer, _ in shape.polygons for position in outer]
    latitudes, longitudes = [p[0] for p in corners], [p[1] for p in corners]
    area = sum(_ring_area(o) - sum(_ring_area(h) for h in holes) for o, holes in shape.polygons)
    return Place(
        code, shape, (min(latitudes), min(longitudes), max(latitudes), max(longitudes)), area
    )


def read_places(
    tree: Tree, codes: list[str], raws: dict[str, object], max_vertices: int
) -> tuple[list[Place], list[str]]:
    """The places that have a drawn area, and the codes that have none. A place's own polygon
    is its picture. Without one it is the polygons of its leaves, but only when all of them
    have one: part of a place would be scored as if it were the whole."""

    def polygons(code: str) -> tuple:
        try:
            shape = read_shape(raws.get(code), max_vertices)
        except GeometryProblem:
            return ()
        return shape.polygons if shape else ()

    places, without = [], []
    for code in codes:
        drawn = polygons(code)
        if not drawn and tree.children.get(code):
            parts = [polygons(leaf) for leaf in sorted(tree.leaves_of(code))]
            drawn = tuple(p for part in parts for p in part) if all(parts) else ()
        place = _place(code, Shape(polygons=drawn)) if drawn else None
        if place and place.area > 0:
            places.append(place)
        else:
            without.append(code)
    return places, without


def _resolution_for(first: Place, second: Place, settings: Settings) -> int:
    """The finest grid on which both shapes stay within the number of cells aimed for."""
    rings = [outer for place in (first, second) for outer, _ in place.shape.polygons]
    for resolution in range(_FINEST, 0, -1):
        cells = sum(box_cells(ring, resolution) for ring in rings)
        room = sum(fill_slots(ring, resolution) for ring in rings)
        if cells <= settings.match_cells and room <= 4 * settings.geometry_max_cells:
            return resolution
    return 0


def _apart(a: Box, b: Box) -> bool:
    return a[2] <= b[0] or b[2] <= a[0] or a[3] <= b[1] or b[3] <= a[1]


def _candidates(
    first: list[Place], second: list[Place], settings: Settings, budget: Budget
) -> list[list[Place]]:
    """For each place of the first side, the places of the second worth laying on a grid.
    Overlap can never exceed the smaller area over the larger, so most pairs are ruled out
    before any grid is made. The margin allows for the grid's rounding."""
    least, most, count, found = 0.9 * settings.match_review_from, settings.match_max_pairs, 0, []
    for a in first:
        budget.check()
        near = [
            b
            for b in second
            if min(a.area, b.area) / max(a.area, b.area) >= least and not _apart(a.box, b.box)
        ]
        count += len(near)
        if count > most:
            raise TooMuch(f"more than {most} pairs of places overlap enough to need comparing")
        found.append(near)
    return found


def score_pairs(
    first: list[Place], second: list[Place], settings: Settings, budget: Budget | None = None
) -> list[Pair]:
    """Every pair whose confidence reaches the review level, best first. Raises TooMuch
    before any grid is made when there are too many pairs, and when the time runs out."""
    budget = budget or Budget(settings)

    def cells(place: Place, resolution: int) -> frozenset[str]:
        return cells_of(place.shape, resolution, settings.geometry_max_cells).cells

    held = Held(settings.match_cells_held, cells)
    found = []
    for a, near in zip(first, _candidates(first, second, settings, budget), strict=True):
        own: dict[int, frozenset[str]] = {}  # this place's cells, gone with the loop's next turn
        for b in near:
            budget.check()
            resolution = _resolution_for(a, b, settings)
            if resolution not in own:
                own[resolution] = cells(a, resolution)
            in_a, in_b = own[resolution], held.get(b, resolution)
            both = len(in_a & in_b)
            either = len(in_a) + len(in_b) - both
            confidence = round(both / either, 4)
            if confidence >= settings.match_review_from:
                counts = (resolution, both, either)
                found.append(Pair(a.code, b.code, confidence, BASIS_SHAPE, *counts))
    return sorted(found, key=lambda p: (-p.confidence, p.first, p.second))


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
        if pair.confidence < same_from:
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
