"""One /match request: its sides, and the pairs between the first side and each other one.

The first side is the reference. Every other side is paired against it with the same
scoring, and one bound on pairs and on time covers the whole request. Every pair that was
scored is returned with a band, which is a label: nothing is held back for a low score."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field

from app.errors import invalid, not_found
from app.geometry_footprint import GeometryStore
from app.match_layout import layout
from app.match_report import groups, measures, summary, villages
from app.schemas import MatchRequest, MatchSide
from app.settings import Settings
from app.similarity import (
    BASIS_CODE,
    BASIS_DISTANCE,
    Budget,
    Pair,
    Place,
    TooMuch,
    band,
    best_for_both,
    candidates,
    choose,
    distance_metres,
    picture,
    read_places,
    score_candidates,
)
from app.tree import Tree

NARROW = "name a node in `within`"
POINT = "it is drawn as a point, and no drawn place on another side holds it"


@dataclass
class Side:
    index: int
    asked: MatchSide
    tree: Tree
    codes: list[str]
    places: dict[str, Place] = field(default_factory=dict)
    reasons: dict[str, str] = field(default_factory=dict)

    @property
    def named(self) -> bool:
        return self.asked.codes is not None

    @property
    def type(self) -> str:
        return self.asked.hierarchyType

    def drawn(self, skip: set[str]) -> list[Place]:
        return [p for code, p in self.places.items() if p.area > 0 and code not in skip]

    def points(self, skip: set[str]) -> list[Place]:
        return [p for code, p in self.places.items() if not p.area and code not in skip]


@dataclass
class Against:
    """The first side against one other."""

    other: Side
    shared: set[str]  # one boundary on both sides: nothing to score
    pairs: list[Pair] = field(default_factory=list)
    by_distance: list[tuple[Place, Place]] = field(default_factory=list)


def sides_asked(request: MatchRequest, settings: Settings) -> tuple[list[MatchSide], bool]:
    """The sides, and whether they came as `first` and `second`."""
    most_sides, most_codes = settings.match_max_sides, settings.match_max_codes
    if request.sides is None:
        if request.first is None or request.second is None:
            raise invalid("name the places to match in `sides`, or in `first` and `second`")
        asked = [request.first, request.second]
    elif request.first or request.second:
        raise invalid("give `sides`, or `first` and `second`, not both")
    elif not 2 <= len(request.sides) <= most_sides:
        raise invalid(f"`sides` takes 2 to {most_sides} entries")
    else:
        asked = request.sides
    for side in asked:
        if side.codes is None:
            continue
        if side.boundaryType or side.within:
            raise invalid("a side gives `codes`, or `boundaryType` and `within`, not both")
        if len(side.codes) > most_codes:
            raise invalid(f"a side names at most {most_codes} `codes`")
    unnamed = [side.hierarchyType for side in asked if side.codes is None]
    named = {side.hierarchyType for side in asked if side.codes is not None}
    if len(unnamed) != len(set(unnamed)) or named & set(unnamed):
        if request.sides is None:
            raise invalid("name two different hierarchy types to match")
        raise invalid("two sides may name one hierarchy type only when both give `codes`")
    return asked, request.sides is None


def _codes_of(tree: Tree, side: MatchSide) -> list[str]:
    """The codes of one side, checked against the caller's own words."""
    if side.codes is not None:
        for code in side.codes:
            if code not in tree.nodes:
                raise not_found(f"boundary {code} is not in hierarchy type {side.hierarchyType}")
        return list(dict.fromkeys(side.codes))
    if side.within and side.within not in tree.nodes:
        raise not_found(f"boundary {side.within} is not in hierarchy type {side.hierarchyType}")
    if side.boundaryType is None:
        return sorted(tree.leaves_of(side.within) if side.within else tree.all_leaves)
    if side.boundaryType not in tree.levels:
        raise not_found(f"{side.hierarchyType} has no level {side.boundaryType}")
    return sorted(
        code
        for code in tree.codes_at(side.boundaryType)
        if not side.within or side.within in tree.nodes[code].path
    )


def load(
    request: MatchRequest,
    asked: list[MatchSide],
    tree_of: Callable[[str], Tree],
    geometry: GeometryStore,
    settings: Settings,
) -> tuple[list[Side], list[Against]]:
    """Each side with the geometry of its places. Trees are read first: that is the check
    that the caller may see them, and no geometry is fetched before it."""
    trees = [tree_of(side.hierarchyType) for side in asked]
    sides = [
        Side(n, a, t, _codes_of(t, a)) for n, (a, t) in enumerate(zip(asked, trees, strict=True))
    ]
    first, others = sides[0], sides[1:]
    against = [Against(other, set(first.codes) & set(other.codes)) for other in others]
    everywhere = set.intersection(*(one.shared for one in against))
    for side, skip in [(first, everywhere), *((one.other, one.shared) for one in against)]:
        # A boundary on both sides is not scored, so its geometry is read only to draw it.
        listed = [code for code in side.codes if request.includeLayout or code not in skip]
        needed = {leaf for code in listed for leaf in side.tree.leaves_of(code)} | set(listed)
        if len(needed) > settings.geometry_max_leaves:
            raise invalid(
                f"{side.type} needs the geometry of {len(needed)} boundaries and at "
                f"most {settings.geometry_max_leaves} are read; {NARROW}"
            )
        raws = geometry.get(request.tenantId, sorted(needed), request.RequestInfo)
        side.places, side.reasons = read_places(
            side.tree, listed, raws, settings.geometry_max_vertices
        )
    return sides, against


def _inside(point: Place, place: Place) -> bool:
    (latitude, longitude), (south, west, north, east) = point.centre, place.box
    return south <= latitude <= north and west <= longitude <= east


def _by_distance(
    first: Side, ours: list[Place], one: Against, every: bool, budget: Budget
) -> list[tuple[Place, Place]]:
    """A point has no area to overlap: only how far it is from the places around it, which
    are those whose box holds it, or all of them when the caller named the places. These
    pairs count towards the request's bound like any other."""
    kept: list[tuple[Place, Place]] = []

    def keep(p: Place, others: list[Place]) -> None:
        budget.check()
        near = [
            (p, q)
            for q in others
            if every or (p.area and _inside(q, p)) or (q.area and _inside(p, q))
        ]
        budget.take(len(near))
        kept.extend(near)

    theirs = [q for code, q in one.other.places.items() if code not in one.shared]
    for p in first.points(one.shared):
        keep(p, theirs)
    their_points = one.other.points(one.shared)
    for p in ours if their_points else []:
        keep(p, their_points)
    return kept


def score(first: Side, against: list[Against], settings: Settings, budget: Budget) -> int:
    """Fills in the pairs of every other side and returns how many were laid on a grid. The
    candidates of all sides are counted before any grid is made, so a request over the bound
    on pairs is refused at once."""
    planned = []
    for one in against:
        every = first.named and one.other.named
        ours, theirs = first.drawn(one.shared), one.other.drawn(one.shared)
        planned.append((one, ours, candidates(ours, theirs, settings, budget, every), every))
        one.by_distance = _by_distance(first, ours, one, every, budget)
    for one, ours, found, every in planned:
        one.pairs = score_candidates(ours, found, settings, budget, zeros=every)
    return sum(len(near) for _, _, found, _ in planned for near in found)


class Rows:
    """The rows of an answer. A picture is drawn once however often its pair is listed."""

    def __init__(self, first: Side, request: MatchRequest, settings: Settings, budget: Budget):
        self.first, self.settings, self.budget = first, settings, budget
        self.pictured = request.includeMatrix
        self._pictures: dict[tuple[int, str, str], list[str]] = {}

    def matrix(self, one: Against, pair: Pair) -> dict:
        if not self.pictured or pair.resolution is None:
            return {}
        key = (one.other.index, pair.first, pair.second)
        if key not in self._pictures:
            self.budget.check()
            shapes = (self.first.places[pair.first], one.other.places[pair.second])
            self._pictures[key] = picture(pair, shapes, self.settings)
        return {"matrix": self._pictures[key]}

    def start(self, one: Against, first: str, second: str, basis: str) -> dict:
        return {
            "side": one.other.index,
            "hierarchyType": one.other.type,
            "boundaryCode": first,
            "similarBoundaryCode": second,
            "basis": basis,
        }

    def scored(self, one: Against, pair: Pair, mutual: set[tuple[str, str]]) -> dict:
        a, b = self.first.places[pair.first], one.other.places[pair.second]
        body = {
            **self.start(one, pair.first, pair.second, pair.basis),
            "confidence": pair.confidence,
            "band": band(pair.level, self.settings),
            "bestForBoth": (pair.first, pair.second) in mutual,
            "shareOfFirstInSecond": round(pair.in_both / pair.of_first, 4)
            if pair.of_first
            else 0.0,
            "shareOfSecondInFirst": round(pair.in_both / pair.of_second, 4)
            if pair.of_second
            else 0.0,
            "distanceMetres": distance_metres(a, b),
            "areaSqKm": {"first": round(a.square_km, 4), "second": round(b.square_km, 4)},
        }
        if pair.resolution is not None:
            body |= {
                "cellsInBoth": pair.in_both,
                "cellsInEither": pair.in_either,
                "cellResolution": pair.resolution,
            }
        return body | self.matrix(one, pair)

    def of(self, one: Against) -> list[dict]:
        mutual = best_for_both(one.pairs)
        same = [
            {
                **self.start(one, code, code, BASIS_CODE),
                "confidence": 1.0,
                "band": band(1.0, self.settings),
                "bestForBoth": True,
            }
            for code in sorted(one.shared)
        ]
        far = [
            {
                **self.start(one, p.code, q.code, BASIS_DISTANCE),
                "confidence": None,
                "band": None,
                "bestForBoth": False,
                "distanceMetres": distance_metres(p, q),
                "note": " and ".join(x.code for x in (p, q) if not x.area)
                + " is drawn as a point, so there is no overlap to measure",
            }
            for p, q in one.by_distance
        ]
        return same + [self.scored(one, pair, mutual) for pair in one.pairs] + far


def as_before(sides: list[Side], one: Against, rows: Rows, settings: Settings) -> dict:
    """What the answer held when `first` and `second` were the only form: the pairs from the
    review level up, split in two, and the lists that went with them."""
    first, second = sides
    listed = [pair for pair in one.pairs if pair.level >= settings.match_review_from]
    matched, review = choose(listed, settings.match_same_from)
    matched = [Pair(code, code, 1.0, BASIS_CODE) for code in sorted(one.shared)] + matched
    done = ({p.first for p in matched}, {p.second for p in matched})
    return {
        "matches": [pair.describe() | rows.matrix(one, pair) for pair in matched],
        "review": [
            {**pair.describe(), **rows.matrix(one, pair), "reason": reason}
            for pair, reason in review
        ],
        "unmatched": {
            name: [code for code in side.codes if code not in found]
            for name, side, found in zip(("first", "second"), sides, done, strict=True)
        },
        "withoutShape": {
            name: [
                code
                for code in side.codes
                if code not in one.shared and not (code in side.places and side.places[code].area)
            ]
            for name, side in zip(("first", "second"), sides, strict=True)
        },
        "villages": [
            {
                "boundaryCode": pair.first,
                "similarVillage": [
                    {
                        "hierarchyType": second.type,
                        "boundaryCode": pair.second,
                        "confidence": pair.confidence,
                    }
                ],
            }
            for pair in matched
        ],
    }


def describe_sides(sides: list[Side], pairs: list[dict]) -> list[dict]:
    """Each place of a side is in exactly one of: a pair, `notMeasured`, `unmatched`."""
    paired = [{row["boundaryCode"] for row in pairs}]
    paired += [
        {row["similarBoundaryCode"] for row in pairs if row["side"] == side.index}
        for side in sides[1:]
    ]
    described = []
    for side, seen in zip(sides, paired, strict=True):
        left = [code for code in side.codes if code not in seen]
        why = {
            code: side.reasons.get(code)
            or (POINT if code in side.places and not side.places[code].area else None)
            for code in left
        }
        described.append(
            {
                "side": side.index,
                "hierarchyType": side.type,
                "places": len(side.codes),
                "inPairs": len(side.codes) - len(left),
                "notMeasured": [
                    {"boundaryCode": code, "reason": why[code]} for code in left if why[code]
                ],
                "unmatched": [code for code in left if not why[code]],
            }
        )
    return described


def run(
    request: MatchRequest,
    tree_of: Callable[[str], Tree],
    geometry: GeometryStore,
    settings: Settings,
) -> dict:
    asked, old_form = sides_asked(request, settings)
    sides, against = load(request, asked, tree_of, geometry, settings)
    budget = Budget(settings)
    rows = Rows(sides[0], request, settings, budget)
    # Over a bound the whole request is refused: part of an answer would read as all of it.
    try:
        scored = score(sides[0], against, settings, budget)
        pairs = [row for one in against for row in rows.of(one)]
        made = groups(sides[0], against, settings, budget)
        # The two-side form keeps its own `villages`, of matched pairs only.
        before = as_before(sides, against[0], rows, settings) if old_form else {}
    except TooMuch as problem:
        raise invalid(f"{problem}; {NARROW}") from problem
    figures = measures(sides, pairs, made, scored, settings)
    return {
        "tenantId": request.tenantId,
        "confidenceIs": "shared area divided by combined area; 1 is the same shape",
        "sameFrom": settings.match_same_from,
        "reviewFrom": settings.match_review_from,
        "summary": summary(sides, pairs, figures, settings),
        "measures": figures,
        "villages": villages(made),
        **before,
        "sides": describe_sides(sides, pairs),
        "pairs": pairs,
        "groups": made,
        **({"layout": layout(sides, settings)} if request.includeLayout else {}),
    }
