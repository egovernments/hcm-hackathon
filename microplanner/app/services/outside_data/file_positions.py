"""Coordinates in the files that can't be right, judged by what HCM knows (docs/database.md, Ch 10.7).

A village stands where its households were registered, or in its outline. Without either, it is at least in
the same part of the country as the other villages. Coordinates that say something else are not used: one
village on another continent would stretch the area in which buildings are looked for. The file keeps what it
says.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from math import cos, hypot, radians
from statistics import median
from typing import Any

from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import Session

from app.adapters.db.models import (
    BoundaryShape,
    IssueSeverity,
    IssueType,
    Location,
    LocationLevel,
    PointSource,
    ReferenceDataset,
    ReferenceSource,
    ReferenceValue,
    SheetRow,
)
from app.services.issues.commands import NewIssue, sync_issues
from app.services.issues.wording import finding_key, some
from app.services.planning.store import as_number, one_of
from app.services.planning.tree import usable_point

SWAPPED = "coordinates_swapped"
FAR_AWAY = "coordinates_far_away"
RULES = (SWAPPED, FAR_AWAY)

FROM_ITS_VILLAGE_KM = 50.0  # a reading taken at the health centre is not perfect, but possible
FROM_THE_OTHERS_KM = 300.0  # a large province is still one plan
KM_PER_DEGREE = 111.32
KEPT_IN_EVIDENCE = 100

Point = tuple[float, float]  # latitude, longitude


@dataclass(frozen=True)
class WrongPosition:
    location_id: str
    name: str
    in_file: Point
    swapped: Point | None  # the right place, if the two numbers only changed places
    km_away: float


def drop_wrong_positions(session: Session, microplan_id: str) -> None:
    """Before anything is compared with a map. The village then gets HCM's position, if there is one."""
    wrong = _wrong_positions(session, microplan_id)
    if wrong:
        stmt = (
            update(Location)
            .where(
                Location.id == one_of(w.location_id for w in wrong), Location.point_source == PointSource.FILE
            )
            .values(point=None, point_source=None)
        )
        session.execute(stmt.execution_options(synchronize_session=False))


def check_file_positions(session: Session, microplan_id: str) -> None:
    wrong = _wrong_positions(session, microplan_id)
    swapped = [w for w in wrong if w.swapped]
    far = [w for w in wrong if not w.swapped]
    found = [_swapped(swapped)] if swapped else []
    found += [_far_away(far)] if far else []
    sync_issues(session, microplan_id, found, rules=RULES)


def _wrong_positions(session: Session, microplan_id: str) -> list[WrongPosition]:
    """What a user has placed is theirs."""
    latitude, longitude = (as_number(SheetRow.clean_values[key]) for key in ("lat", "lon"))
    stmt = (
        select(Location.id, Location.name, Location.boundary_code, latitude, longitude)
        .join(SheetRow, Location.sheet_row_id == SheetRow.id)
        .where(
            Location.microplan_id == microplan_id,
            Location.level == LocationLevel.SETTLEMENT,
            or_(Location.point_source.is_(None), Location.point_source != PointSource.USER),
            latitude.is_not(None),
            longitude.is_not(None),
        )
        .order_by(Location.name, Location.id)
    )
    villages = [
        (id_, name, code, point)
        for id_, name, code, lat, lon in session.execute(stmt)
        if (point := usable_point(lat, lon))
    ]
    if not villages:
        return []
    known = _known_to_hcm(session, microplan_id)
    middle = _middle(known.values() or [point for *_, point in villages])
    wrong = []
    for id_, name, code, point in villages:
        home = known.get(code or "")
        there, limit = (home, FROM_ITS_VILLAGE_KM) if home else (middle, FROM_THE_OTHERS_KM)
        km = _km(point, there)
        if km > limit:
            other_way = usable_point(point[1], point[0])
            fits = other_way is not None and _km(other_way, there) <= limit
            wrong.append(WrongPosition(id_, name, point, other_way if fits else None, km))
    return wrong


def _known_to_hcm(session: Session, microplan_id: str) -> dict[str, Point]:
    """Village code -> the middle of its households, else of its outline."""
    of_plan = ReferenceDataset.microplan_id == microplan_id
    inside = func.ST_PointOnSurface(BoundaryShape.shape)
    outlines = (
        select(BoundaryShape.boundary_code, func.ST_Y(inside), func.ST_X(inside))
        .join(ReferenceDataset, BoundaryShape.reference_dataset_id == ReferenceDataset.id)
        .where(of_plan)
    )
    households = (
        select(ReferenceValue.boundary_code, func.ST_Y(ReferenceValue.point), func.ST_X(ReferenceValue.point))
        .join(ReferenceDataset, ReferenceValue.reference_dataset_id == ReferenceDataset.id)
        .where(
            of_plan,
            ReferenceDataset.source == ReferenceSource.GOLDEN_SET,
            ReferenceValue.point.is_not(None),
        )
    )
    return {
        code: (latitude, longitude)
        for stmt in (outlines, households)
        for code, latitude, longitude in session.execute(stmt)
    }


def _middle(points: Iterable[Point]) -> Point:
    """The median: a few wrong ones don't move it."""
    latitudes, longitudes = zip(*points, strict=True)
    return median(latitudes), median(longitudes)


def _km(a: Point, b: Point) -> float:
    """Straight line, good enough to tell a village from another country."""
    east = (a[1] - b[1]) * cos(radians((a[0] + b[0]) / 2))
    return hypot(a[0] - b[0], east) * KM_PER_DEGREE


# ---------------------------------------------------------------- issues
def _issue(rule: str, wrong: list[WrongPosition], message: str, **more: Any) -> NewIssue:
    return NewIssue(
        type=IssueType.PROBLEM,
        severity=IssueSeverity.WARNING,
        rule=rule,
        message=message,
        dedupe_key=finding_key(rule, (f"{w.location_id}:{w.in_file}" for w in wrong)),
        evidence={
            "village_count": len(wrong),
            "villages": [
                {
                    "location_id": w.location_id,
                    "name": w.name,
                    "in_file": list(w.in_file),
                    "km_away": round(w.km_away),
                }
                for w in wrong[:KEPT_IN_EVIDENCE]
            ],
        },
        **more,
    )


def _swapped(wrong: list[WrongPosition]) -> NewIssue:
    return _issue(
        SWAPPED,
        wrong,
        f"{len(wrong)} village(s) have latitude and longitude in the wrong order: "
        f"{some(w.name for w in wrong)}. The numbers of the file are not used. Accept to turn them around.",
        suggested_fix={
            "command": "set_positions",
            "positions": [
                {"location_id": w.location_id, "latitude": w.swapped[0], "longitude": w.swapped[1]}
                for w in wrong
                if w.swapped
            ],
        },
    )


def _far_away(wrong: list[WrongPosition]) -> NewIssue:
    names = [f"{w.name} ({w.km_away:,.0f} km)" for w in wrong]
    return _issue(
        FAR_AWAY,
        wrong,
        f"{len(wrong)} village(s) have coordinates in the file that are far from the place HCM or the other "
        f"villages say: {some(names)}. They are not used. If HCM is wrong, put the village on the map.",
    )
