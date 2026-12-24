"""Which places of two trees are the same place, by how far their drawn shapes overlap.

Each pair of shapes is put on one H3 grid, which makes a matrix: a row per cell, a column per
shape, 1 where the cell is in the shape. The confidence is the rows with two 1s divided by
the rows with any (intersection over union). It is 1 for the same shape and 0 for no overlap,
and a small place inside a large one scores low, which a one-way share would not show.

The grid is chosen per pair, fine enough for the smaller places, because the cells the rest of
the service uses are about the size of a village."""

from __future__ import annotations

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
    in_first: frozenset[str] = frozenset()
    in_second: frozenset[str] = frozenset()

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
            "cellsInBoth": len(self.in_first & self.in_second),
            "cellsInEither": len(self.in_first | self.in_second),
            "cellResolution": self.resolution,
        }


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


def score_pairs(first: list[Place], second: list[Place], settings: Settings) -> list[Pair]:
    """Every pair whose confidence reaches the review level, best first."""
    kept: dict[tuple[str, str, int], frozenset[str]] = {}

    def cells(side: str, place: Place, resolution: int) -> frozenset[str]:
        key = (side, place.code, resolution)
        if key not in kept:
            kept[key] = cells_of(place.shape, resolution, settings.geometry_max_cells).cells
        return kept[key]

    found = []
    for a in first:
        for b in second:
            # Overlap can never exceed the smaller area over the larger, so most pairs are
            # ruled out before any grid is made. The margin allows for the grid's rounding.
            sizes = min(a.area, b.area) / max(a.area, b.area)
            if sizes < 0.9 * settings.match_review_from or _apart(a.box, b.box):
                continue
            resolution = _resolution_for(a, b, settings)
            in_a, in_b = cells("first", a, resolution), cells("second", b, resolution)
            confidence = round(len(in_a & in_b) / len(in_a | in_b), 4)
            if confidence >= settings.match_review_from:
                found.append(Pair(a.code, b.code, confidence, BASIS_SHAPE, resolution, in_a, in_b))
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


def picture(pair: Pair, places: tuple[Place, Place], width: int) -> list[str]:
    """The two shapes laid over each other, north at the top, one character per square:
    0 neither, 1 only the first, 2 only the second, 3 both. For looking at; the confidence is
    counted on the grid itself."""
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
        drawn.append("".join(str((c in pair.in_first) + 2 * (c in pair.in_second)) for c in cells))
    return drawn
