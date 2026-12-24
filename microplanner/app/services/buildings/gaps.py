"""Buildings that belong to nobody, next to each other: a village the plan missed? (Ch 10.9)

One question per group, not one per building, and none about a lonely hut. The user says how many people live
there; the estimate from the roofs is only a help.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass
from math import atan2, degrees, hypot

import numpy as np
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.adapters.db.models import (
    BuildingStatus,
    Issue,
    IssueSeverity,
    IssueType,
    Location,
    LocationLevel,
    Microplan,
)
from app.core.config import get_settings
from app.services.boundary_matching.names import HEALTH_AREA
from app.services.buildings.flat import NOBODY, Index, Metres, nearest
from app.services.buildings.load import PEOPLE_PER_BUILDING
from app.services.buildings.owners import Owners, share_on_map
from app.services.buildings.picture import Missing, Picture, Village
from app.services.issues.commands import NewIssue
from app.services.issues.wording import some
from app.services.planning.rates import RateBook

MISSED = "missed_settlement"
NOT_IN_PLAN = "village_not_in_plan"
UNSURE = "too_few_villages_on_map"
RULES = (MISSED, NOT_IN_PLAN, UNSURE)

SAME_PLACE_M = 500  # a group that moved less than this is the one the user has already decided about
COMPASS = ("N", "NE", "E", "SE", "S", "SW", "W", "NW")


@dataclass(frozen=True)
class Group:
    """Buildings of nobody that stand together."""

    buildings: int
    at: Metres  # one of its buildings, so never an empty field
    area_code: str | None  # of the health area around it, if we have its outline
    area_id: str | None  # empty: the plan does not have that health area
    site_id: str | None  # for a new village here
    nearest: Village | None
    distance_km: float | None
    direction: str  # seen from the nearest village


# ---------------------------------------------------------------- find
def find_groups(session: Session, picture: Picture, owners: Owners, middles: Metres) -> list[Group]:
    """The large ones first. ``middles``: where the villages of the plan are."""
    loose = np.flatnonzero(owners.statuses == BuildingStatus.GAP.value)
    if not len(loose):
        return []
    points = picture.roofs_at[loose]
    clusters = _cluster(session, points, get_settings().gap_group_metres)
    order = np.argsort(clusters, kind="stable")
    parts = np.split(order, np.flatnonzero(np.diff(clusters[order])) + 1)
    large = [points[part] for part in parts if len(part) >= get_settings().gap_min_buildings]
    large.sort(key=len, reverse=True)
    centres = [_centre(part) for part in large]
    codes = _areas_around(session, picture, centres)
    ids = {v.area_code: v.area_id for v in picture.villages if v.area_code}
    groups = []
    for part, centre, code in zip(large, centres, codes, strict=True):
        number = int(nearest(centre[None], middles, np.inf)[0])
        village = picture.villages[number] if number != NOBODY else None
        east, north = centre - middles[number]
        area_id = ids.get(code) if code else village.area_id if village else None
        groups.append(
            Group(
                buildings=len(part),
                at=centre,
                area_code=code,
                area_id=area_id,
                site_id=_site_for(picture, centre, area_id, middles),
                nearest=village,
                distance_km=round(hypot(east, north) / 1000, 1) if village else None,
                direction=COMPASS[round(degrees(atan2(east, north)) / 45) % 8] if village else "",
            )
        )
    return groups


def _site_for(picture: Picture, centre: Metres, area_id: str | None, middles: Metres) -> str | None:
    """Of the nearest village in the same health area; without positions, the busiest site."""
    inside = [n for n, v in enumerate(picture.villages) if v.area_id == area_id]
    if not inside:
        return None
    number = int(nearest(centre[None], middles[inside], np.inf)[0])
    if number != NOBODY:
        return picture.villages[inside[number]].site_id
    return Counter(picture.villages[n].site_id for n in inside).most_common(1)[0][0]


def _cluster(session: Session, points: Metres, metres: float) -> Index:
    """The same number: a chain of buildings, each at most this far from the next one."""
    stmt = text("""
        SELECT ST_ClusterDBSCAN(ST_MakePoint(east, north), :metres, 1) OVER ()
        FROM unnest(CAST(:east AS float8[]), CAST(:north AS float8[]))
            WITH ORDINALITY AS p (east, north, number)
        ORDER BY number
    """)
    values = {"metres": metres, "east": points[:, 0].tolist(), "north": points[:, 1].tolist()}
    return np.array(session.scalars(stmt, values).all(), dtype=np.int64)


def _centre(points: Metres) -> Metres:
    """The building nearest to the middle."""
    distance = np.hypot(*(points - np.median(points, axis=0)).T)
    centre: Metres = points[int(np.argmin(distance))]
    return centre


def _areas_around(session: Session, picture: Picture, centres: list[Metres]) -> list[str | None]:
    """The code of the health area whose outline has the point."""
    if not centres:
        return []
    plan = session.get_one(Microplan, picture.dataset.microplan_id)
    stmt = text("""
        SELECT (
            SELECT s.boundary_code
            FROM boundary_shape s JOIN reference_dataset d ON d.id = s.reference_dataset_id
            WHERE d.microplan_id = :plan AND s.boundary_code = s.path ->> :area_type
              AND ST_Covers(s.shape, ST_SetSRID(ST_MakePoint(p.longitude, p.latitude), 4326))
            ORDER BY ST_Area(s.shape), s.boundary_code LIMIT 1
        )
        FROM unnest(CAST(:latitudes AS float8[]), CAST(:longitudes AS float8[]))
            WITH ORDINALITY AS p (latitude, longitude, number)
        ORDER BY number
    """)
    latitudes, longitudes = zip(*(picture.flat.position(c) for c in centres), strict=True)
    values = {
        "plan": plan.id,
        "area_type": (plan.level_map or {}).get(HEALTH_AREA, ""),
        "latitudes": list(latitudes),
        "longitudes": list(longitudes),
    }
    return list(session.scalars(stmt, values))


# ---------------------------------------------------------------- issues
def gap_issues(
    session: Session, picture: Picture, owners: Owners, groups: list[Group], rates: RateBook
) -> list[NewIssue]:
    others = _not_in_plan(session, picture, owners)
    if (owners.statuses == BuildingStatus.OWNER_UNKNOWN.value).any():
        return [_unsure(share_on_map(picture)), *others]
    keys = _keys(session, picture, groups)
    nowhere = [v.name for v in picture.villages if v.at is None and v.code not in picture.with_outline]
    in_villages = int(np.count_nonzero((owners.number >= 0) & (owners.number < len(picture.villages))))
    measured = _people_of_villages_with_buildings(picture, owners) / in_villages if in_villages else None
    return [
        *(
            _missed(picture, group, key, nowhere=nowhere, measured=measured, rates=rates)
            for group, key in zip(groups, keys, strict=True)
        ),
        *others,
    ]


def _people_of_villages_with_buildings(picture: Picture, owners: Owners) -> float:
    seen = set(np.unique(owners.number).tolist())
    return sum(v.people for number, v in enumerate(picture.villages) if number in seen)


def _keys(session: Session, picture: Picture, groups: list[Group]) -> list[str]:
    """A group keeps its issue when it grows or shrinks a little, so a rejected one stays rejected."""
    stmt = (
        select(Issue.dedupe_key, func.ST_Y(Issue.map_point), func.ST_X(Issue.map_point))
        .where(
            Issue.microplan_id == picture.dataset.microplan_id,
            Issue.rule == MISSED,
            Issue.map_point.is_not(None),
        )
        .order_by(Issue.created_at, Issue.dedupe_key)
    )
    old = {key: picture.flat.metres([(lat, lon)])[0] for key, lat, lon in session.execute(stmt)}
    keys = []
    for group in groups:
        away = {key: float(np.hypot(*(at - group.at))) for key, at in old.items()}
        key = min(away, key=lambda k: away[k], default=None)
        if key is None or away[key] > SAME_PLACE_M:
            latitude, longitude = picture.flat.position(group.at)
            key = f"{MISSED}:{latitude:.4f},{longitude:.4f}"
        old.pop(key, None)  # the next group is another place
        keys.append(key)
    return keys


def _missed(
    picture: Picture,
    group: Group,
    key: str,
    *,
    nowhere: list[str],
    measured: float | None,
    rates: RateBook,
) -> NewIssue:
    at = picture.flat.position(group.at)
    per_building = rates.at(group.area_id)[PEOPLE_PER_BUILDING]
    people = round(group.buildings * per_building)
    village = group.nearest
    message = f"{group.buildings} buildings"
    if village:
        message += f" {group.distance_km} km {group.direction} of {village.name} ({village.area_name})"
    message += " are in no village. "
    message += f"About {people:,} people may live there, at {per_building:g} per building"
    message += f" (in the villages of this plan it is {measured:.1f}). " if measured else ". "
    fix = None
    if group.site_id is None:
        message += f"The plan has no village in its health area ({group.area_code or 'unknown'})."
    else:
        message += (
            f"If it is a village the plan missed, edit to enter its people and add it, served by "
            f"{picture.sites[group.site_id].name}. Reject if no one lives there."
        )
        fix = {
            "command": "add_settlement",
            # A first name. With the direction, because a village can have several gaps around it.
            "name": f"Near {village.name}, {group.distance_km} km {group.direction}" if village else "New",
            "health_area_id": group.area_id,
            "served_by_id": group.site_id,
            "population": None,  # only the user can say it
            "latitude": round(at[0], 6),
            "longitude": round(at[1], 6),
        }
    if nowhere:
        message += f" First make sure it is not one of these, whose place is unknown: {some(nowhere)}."
    return NewIssue(
        type=IssueType.SUGGESTION,
        severity=IssueSeverity.WARNING,
        rule=MISSED,
        message=message,
        dedupe_key=key,
        location_id=group.area_id,
        evidence={
            "buildings": group.buildings,
            "estimated_people": people,
            "people_per_building": per_building,
            "people_per_building_in_villages": None if measured is None else round(measured, 1),
            "nearest_village_id": village.id if village else None,
            "distance_km": group.distance_km,
            "latitude": round(at[0], 6),
            "longitude": round(at[1], 6),
        },
        suggested_fix=fix,
        at=at,
    )


def _unsure(share: float) -> NewIssue:
    return NewIssue(
        type=IssueType.INFO,
        severity=IssueSeverity.INFO,
        rule=UNSURE,
        message=(
            f"Only {share:.0%} of the people live in villages with a known place, so missed buildings can't "
            "be identified reliably. Load the outlines or the last campaign's households, or set positions."
        ),
        dedupe_key=UNSURE,
        evidence={"share_on_map": round(share, 3)},
    )


def _not_in_plan(session: Session, picture: Picture, owners: Owners) -> list[NewIssue]:
    """Villages that only an outline tells about: about the others the golden set asks already (Ch 10.7)."""
    first = len(picture.villages)
    numbers, counts = np.unique(owners.number[owners.number >= first], return_counts=True)
    by_area: dict[str | None, list[tuple[Missing, int]]] = defaultdict(list)
    for number, count in zip((numbers - first).tolist(), counts.tolist(), strict=True):
        village = picture.missing[number]
        if village.people is None and count >= get_settings().gap_min_buildings:
            by_area[village.area_code].append((village, count))
    if not by_area:
        return []
    stmt = select(Location.boundary_code, Location.id, Location.name).where(
        Location.microplan_id == picture.dataset.microplan_id,
        Location.level == LocationLevel.HEALTH_AREA,
        Location.boundary_code.is_not(None),
    )
    areas = {code: (id_, name) for code, id_, name in session.execute(stmt)}
    found = []
    for code, villages in by_area.items():
        area_id, name = areas.get(code or "", (None, picture.area_names.get(code or "")))
        where = f"{name}: " if name else ""
        found.append(
            NewIssue(
                type=IssueType.PROBLEM,
                severity=IssueSeverity.WARNING,
                rule=NOT_IN_PLAN,
                message=(
                    f"{where}HCM has {len(villages)} village(s) with buildings that are not in the plan: "
                    f"{some(f'{v.name} ({count} buildings)' for v, count in villages)}. "
                    "Add them, or upload the file they are in."
                ),
                dedupe_key=f"{NOT_IN_PLAN}:{code}",
                location_id=area_id,
                evidence={
                    "boundary_code": code,
                    "villages": [
                        {"boundary_code": v.code, "name": v.name, "buildings": count} for v, count in villages
                    ],
                },
            )
        )
    return found
