"""Where a site was in an earlier campaign, as a suggestion (docs/database.md, Ch 10.9).

The files say which villages a site serves, but not where it stands. HCM knows many of these sites as a
facility with an address. The user decides: use that place again, or choose another one.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Collection
from dataclasses import dataclass
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.adapters.db.models import (
    BoundaryMatchStatus,
    Issue,
    IssueSeverity,
    IssueStatus,
    IssueType,
    Location,
    LocationLevel,
)
from app.adapters.hcm.boundary import BoundaryNode
from app.adapters.hcm.tables import Facility
from app.core.config import get_settings
from app.services.boundary_matching.area import Area
from app.services.boundary_matching.names import HEALTH_AREA, SETTLEMENT, SITE, Pool, match_name
from app.services.issues.commands import NewIssue, close_issues, sync_issues
from app.services.planning.tree import usable_point

LAST_PLACE = "last_site_place"


@dataclass(frozen=True)
class EarlierPlace:
    """A facility of HCM in the area of the plan."""

    facility: Facility
    area: BoundaryNode | None  # its health area
    village: BoundaryNode | None  # all that is known when HCM has no position
    point: tuple[float, float] | None


def earlier_places(area: Area, facilities: Collection[Facility]) -> list[EarlierPlace]:
    nodes = area.pool(SETTLEMENT).nodes
    return [
        EarlierPlace(
            facility=f,
            area=area.lift(f.boundary_code, HEALTH_AREA),
            village=nodes.get(f.boundary_code),
            point=usable_point(*f.point) if f.point else None,
        )
        for f in facilities
    ]


def suggest_last_places(session: Session, microplan_id: str, places: Collection[EarlierPlace]) -> None:
    """After a build. One question for each site that nobody has placed and HCM knows."""
    by_area: dict[str, dict[str, EarlierPlace]] = defaultdict(dict)
    for p in places:
        if p.area is not None and (p.point or p.village):
            by_area[p.area.code][p.facility.code] = p
    pools = {code: _pool(found.values()) for code, found in by_area.items()}
    villages = _placed_villages(session, microplan_id)
    found = []
    for site_id, site_name, area_code in _unplaced_sites(session, microplan_id):
        if area_code not in pools:
            continue
        match = match_name(site_name, pools[area_code], auto=get_settings().boundary_auto_match, suggest=100)
        if match.status is BoundaryMatchStatus.MATCHED:
            place = by_area[area_code][match.candidates[0].node.code]
            issue = _question(site_id, site_name, place, villages)
            found += [issue] if issue else []
    sync_issues(session, microplan_id, found, rules=[LAST_PLACE])


def close_answered(session: Session, microplan_id: str) -> None:
    """The site has a place now, however it got it: accepting would move it."""
    stmt = (
        select(Issue.id)
        .join(Location, Issue.location_id == Location.id)
        .where(
            Issue.microplan_id == microplan_id,
            Issue.rule == LAST_PLACE,
            Issue.status == IssueStatus.OPEN.value,
            or_(Location.point.is_not(None), Location.located_in_id.is_not(None)),
        )
    )
    close_issues(session, microplan_id, list(session.scalars(stmt)), "The site has a place now")


def _pool(places: Collection[EarlierPlace]) -> Pool:
    nodes = [
        BoundaryNode(code=p.facility.code, name=p.facility.name, level=SITE, parent_code=None) for p in places
    ]
    return Pool(nodes, SITE)


def _unplaced_sites(session: Session, microplan_id: str) -> list[tuple[str, str, str]]:
    area = select(Location.id, Location.boundary_code).subquery()
    stmt = (
        select(Location.id, Location.name, area.c.boundary_code)
        .join(area, Location.parent_id == area.c.id)
        .where(
            Location.microplan_id == microplan_id,
            Location.level == LocationLevel.SITE,
            Location.point.is_(None),
            Location.located_in_id.is_(None),
            area.c.boundary_code.is_not(None),
        )
        .order_by(Location.name, Location.id)
    )
    return [(id_, name, code) for id_, name, code in session.execute(stmt)]


def _placed_villages(session: Session, microplan_id: str) -> dict[str, tuple[str, float, float]]:
    """HCM code -> the village of the plan and where it is."""
    stmt = select(
        Location.boundary_code, Location.id, func.ST_Y(Location.point), func.ST_X(Location.point)
    ).where(
        Location.microplan_id == microplan_id,
        Location.level == LocationLevel.SETTLEMENT,
        Location.boundary_code.is_not(None),
        Location.point.is_not(None),
    )
    return {str(code): (id_, lat, lon) for code, id_, lat, lon in session.execute(stmt)}


def _question(
    site_id: str, name: str, place: EarlierPlace, villages: dict[str, tuple[str, float, float]]
) -> NewIssue | None:
    """None: HCM knows only its village, and the plan does not say where that is."""
    fix: dict[str, Any] = {"command": "set_position", "location_id": site_id}
    if place.point is not None:
        at = place.point
        key = f"{at[0]:.5f}:{at[1]:.5f}"
        fix |= {"latitude": at[0], "longitude": at[1]}
        where = "at this place"
        if place.village is not None:
            where += f" in {place.village.name}"
    elif place.village is not None and place.village.code in villages:
        village_id, *middle = villages[place.village.code]
        at, key = (middle[0], middle[1]), place.village.code
        fix |= {"located_in_id": village_id}
        where = f"in {place.village.name} (approximate: only the village is known)"
    else:
        return None
    return NewIssue(
        type=IssueType.SUGGESTION,
        severity=IssueSeverity.INFO,
        rule=LAST_PLACE,
        message=(
            f"{name}: in an earlier campaign it was {where}. Accept to use the same place again, or choose "
            "another one."
        ),
        # Another facility or another place is a new question, also after a decision.
        dedupe_key=f"{LAST_PLACE}:{site_id}:{place.facility.code}:{key}",
        location_id=site_id,
        evidence={
            "facility_code": place.facility.code,
            "facility_name": place.facility.name,
            "facility_type": place.facility.kind,
            "village": place.village.name if place.village else None,
            "approximate": place.point is None,
        },
        suggested_fix=fix,
        at=at,
    )
