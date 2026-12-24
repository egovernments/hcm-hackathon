"""What a /match answer says beyond its pairs: the groups a place of the first side forms
with its best partner on each other side, the figures for the whole request, and a few plain
sentences made from those figures by fixed wording. The same request gives the same words."""

from __future__ import annotations

from statistics import fmean, median
from typing import TYPE_CHECKING

from app.settings import Settings
from app.similarity import BANDS, BASIS_CODE, Budget, band, distance_metres, together

if TYPE_CHECKING:
    from app.matching import Against, Side


def _spread(values: list[float], digits: int) -> dict | None:
    if not values:
        return None
    return {"mean": round(fmean(values), digits), "median": round(median(values), digits)}


def groups(first: Side, against: list[Against], settings: Settings, budget: Budget) -> list[dict]:
    """One group per place of the first side that has a partner on any other side: the place
    and its best partner on each. The confidence of a group is counted on one grid for all of
    its members, so it is never higher than that of its weakest pair."""
    best = [{} for _ in against]  # pairs come best first, so the first seen for a code stays
    for found, one in zip(best, against, strict=True):
        for pair in one.pairs:
            if pair.confidence > 0:
                found.setdefault(pair.first, pair)
    made = []
    for code in first.codes:
        members, drawn, scored = [], [first.places.get(code)], []
        for found, one in zip(best, against, strict=True):
            pair = found.get(code)
            if code not in one.shared and pair is None:
                continue
            level = 1.0 if pair is None else pair.level
            members.append(
                {
                    "side": one.other.index,
                    "hierarchyType": one.other.type,
                    "boundaryCode": code if pair is None else pair.second,
                    "confidence": 1.0 if pair is None else pair.confidence,
                    "band": band(level, settings),
                }
            )
            if pair is not None:
                drawn.append(one.other.places[pair.second])
                scored.append(pair)
        if not members:
            continue
        group = {
            "boundaryCode": code,
            "members": [{"side": 0, "hierarchyType": first.type, "boundaryCode": code}, *members],
        }
        if len(scored) > 1:
            budget.check()
            resolution, in_all, in_any = together(drawn, settings)
            level = in_all / in_any
        elif scored:  # two shapes: the pair has been counted already
            (pair,) = scored
            resolution, in_all, in_any, level = (
                pair.resolution,
                pair.in_both,
                pair.in_either,
                pair.level,
            )
        else:  # the same boundary on every side
            resolution = in_all = in_any = None
            level = 1.0
        apart = [
            distance_metres(a, b) for n, a in enumerate(drawn) for b in drawn[n + 1 :] if a and b
        ]
        made.append(
            group
            | {
                "confidence": round(level, 4),
                "band": band(level, settings),
                "cellsInAll": in_all,
                "cellsInAny": in_any,
                "cellResolution": resolution,
                "distanceMetres": _spread(apart, 1),
                "onAllSides": len(members) == len(against),
            }
        )
    return made


def villages(made: list[dict]) -> list[dict]:
    """The block a merged campaign's configuration takes: for each place its best partner on
    each other side, whatever the confidence. The band says which are below the level."""
    return [
        {
            "boundaryCode": group["boundaryCode"],
            "similarVillage": [
                {
                    key: member[key]
                    for key in ("hierarchyType", "boundaryCode", "confidence", "band")
                }
                for member in group["members"][1:]
            ],
        }
        for group in made
    ]


def measures(
    sides: list[Side], pairs: list[dict], made: list[dict], scored: int, settings: Settings
) -> dict:
    first, others = sides[0], sides[1:]
    with_band = [row for row in pairs if row["band"]]
    partners = []
    for other in others:
        mine = [m for group in made for m in group["members"][1:] if m["side"] == other.index]
        counts = {name: sum(1 for m in mine if m["band"] == name) for name in BANDS}
        level = settings.match_review_from
        near = [
            row["distanceMetres"]
            for row in pairs
            if row["side"] == other.index
            and row.get("distanceMetres") is not None
            and row["bestForBoth"]
            and row["confidence"] >= level
        ]
        partners.append(
            {
                "side": other.index,
                "hierarchyType": other.type,
                **counts,
                "none": len(first.codes) - len(mine),
                "medianDistanceMetres": round(median(near), 1) if near else None,
            }
        )
    seen = [{group["boundaryCode"] for group in made}]
    seen += [
        {
            row["similarBoundaryCode"]
            for row in pairs
            if row["side"] == other.index and (row["confidence"] or row["basis"] == BASIS_CODE)
        }
        for other in others
    ]
    return {
        "places": [len(side.codes) for side in sides],
        "pairsScored": scored,
        "pairs": len(pairs),
        "bands": {name: sum(1 for row in with_band if row["band"] == name) for name in BANDS},
        "confidence": _spread([row["confidence"] for row in with_band], 4),
        "distanceMetres": _spread(
            [row["distanceMetres"] for row in pairs if row.get("distanceMetres") is not None], 1
        ),
        "bestPartners": partners,
        "withoutPartner": [
            len(set(side.codes) - found) for side, found in zip(sides, seen, strict=True)
        ],
        "groups": {
            "count": len(made),
            "onAllSides": sum(1 for group in made if group["onAllSides"]),
            "confidence": _spread([g["confidence"] for g in made if g["onAllSides"]], 4),
        },
    }


def _far(metres: float) -> str:
    return f"{round(metres)} m" if metres < 1000 else f"{metres / 1000:.1f} km"


def _count(number: int, one: str = "place has", more: str = "places have") -> str:
    return f"{number} {one if number == 1 else more}"


def _of_pair(row: dict) -> str:
    a, b = row["boundaryCode"], row["similarBoundaryCode"]
    if row["basis"] == BASIS_CODE:
        return f"{a} is one boundary on both sides."
    apart = f"their centres are {_far(row['distanceMetres'])} apart."
    if row["confidence"] is None:
        return f"{a} and {b} have no overlap to measure, because one is drawn as a point; {apart}"
    if not row["confidence"]:
        return f"{a} and {b} do not overlap; {apart}"
    return f"{a} and {b} overlap at {row['confidence']:.2f} and {apart}"


def summary(sides: list[Side], pairs: list[dict], figures: dict, settings: Settings) -> str:
    if all(side.named for side in sides) and 0 < len(pairs) <= 3:
        return " ".join(_of_pair(row) for row in pairs)
    types = [side.type for side in sides]
    label = [t if types.count(t) == 1 else f"{t} (side {n + 1})" for n, t in enumerate(types)]
    same, review = f"{settings.match_same_from:g}", f"{settings.match_review_from:g}"
    said = []
    for found in figures["bestPartners"]:
        text = (
            f"Of {figures['places'][0]} places on {label[0]}, "
            f"{_count(found['same'], 'has', 'have')} a partner on {label[found['side']]} "
            f"at {same} or above"
        )
        if found["close"]:
            text += f" and {found['close']} more between {review} and {same}"
        said.append(text + ".")
        if found["weak"]:
            said.append(f"{_count(found['weak'])} only a partner below {review}.")
        if found["medianDistanceMetres"] is not None:
            near = _far(found["medianDistanceMetres"])
            said.append(f"Partners at {review} or above are {near} apart on the median.")
    alone = figures["withoutPartner"][0]
    # With several maps a place can lack a partner on one and have one on another, so the
    # last line says on how many it was looked for.
    many = len(sides) > 2
    if alone:
        said.append(f"{_count(alone)} no partner{' on any other map' if many else ''}.")
    else:
        said.append(f"Every place has a partner{' on at least one other map' if many else ''}.")
    if len(sides) > 2:
        whole = figures["groups"]
        text = f"{_count(whole['onAllSides'], 'place is', 'places are')} on all {len(sides)} sides"
        if whole["confidence"]:
            text += f"; together they overlap at {whole['confidence']['median']:.2f} on the median"
        said.append(text + ".")
    return " ".join(said)
