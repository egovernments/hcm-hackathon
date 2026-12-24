"""How far the plan is from the outside sources, and the issues about it (docs/database.md, Ch 10.7, 10.8).

Runs after every change to the plan, so an accepted number also closes the note about its health area.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass, field
from math import cos, hypot, radians
from typing import Any

from sqlalchemy import bindparam, func, select, update
from sqlalchemy.orm import Session, aliased

from app.adapters.db.models import (
    BoundaryMatchStatus,
    DataSource,
    IssueSeverity,
    IssueType,
    Location,
    LocationLevel,
    LocationValue,
    Microplan,
    PointSource,
    ReferenceDataset,
    ReferenceSource,
    ReferenceValue,
)
from app.adapters.hcm.boundary import BoundaryNode
from app.core.config import get_settings
from app.services.boundary_matching.names import SETTLEMENT, Pool, match_name
from app.services.collecting.empty import said_empty
from app.services.issues.commands import NewIssue, sync_issues
from app.services.issues.wording import SHOWN, some
from app.services.mapping.issues import uncounted_villages
from app.services.outside_data.compare import POPULATION
from app.services.planning.store import as_number

VILLAGE_GAP = "source_gap_golden"
MISSING = "missing_from_file"
AREA_MISSING = "area_missing_from_file"
AREA_GAP = "area_gap_worldpop"
RULES = (VILLAGE_GAP, MISSING, AREA_MISSING, AREA_GAP)

Position = tuple[float, float]  # latitude, longitude


@dataclass(frozen=True)
class _Village:
    """A village of the plan."""

    id: str
    name: str
    code: str | None
    area_id: str
    site_id: str
    site_name: str
    at: Position | None
    people: float


@dataclass
class _Place:
    """What the plan has for one HCM boundary: a village, a health area or all of it."""

    location_id: str
    villages: list[_Village] = field(default_factory=list)
    is_plan: bool = False

    @property
    def people(self) -> float:
        return sum(v.people for v in self.villages)

    @property
    def share_on_map(self) -> float:
        """Of the people, not of the villages: a hamlet that can't be placed changes little."""
        return sum(v.people for v in self.villages if v.at) / self.people


@dataclass(frozen=True)
class _Said:
    """One number of an outside source."""

    id: str
    source: ReferenceSource
    year: int
    code: str
    name: str
    parent_code: str | None
    value: int
    detail: dict[str, Any]
    at: Position | None
    location_id: str | None
    gap_percent: float | None


@dataclass(frozen=True)
class _Known:
    """What the files or the field said about villages that are not in the plan."""

    uncounted: dict[str, int]  # HCM code -> row of the file, for villages without a number of people
    empty: set[str]  # HCM codes: the field says that nobody lives there
    collects: bool  # the plan comes from a form, so there is no file to upload


def check_sources(session: Session, microplan_id: str) -> None:
    said = _said(session, microplan_id)
    found: list[NewIssue] = []
    if said:
        place_villages(session, microplan_id)
        ours = _ours(session, microplan_id)
        known = _Known(
            uncounted=_in_file_uncounted(session, microplan_id, said, ours),
            empty=said_empty(session, microplan_id),
            collects=session.get_one(Microplan, microplan_id).data_source is DataSource.COLLECT,
        )
        found = _issues(said, ours, known)
        _save_gaps(session, said, ours)
    sync_issues(session, microplan_id, found, rules=RULES)


# ---------------------------------------------------------------- read
def _said(session: Session, microplan_id: str) -> list[_Said]:
    value = ReferenceValue
    stmt = (
        select(
            value.id,
            ReferenceDataset.source,
            ReferenceDataset.data_year,
            value.boundary_code,
            value.boundary_name,
            value.parent_code,
            value.value,
            value.detail,
            func.ST_Y(value.point),
            func.ST_X(value.point),
            value.location_id,
            value.gap_percent,
        )
        .join(ReferenceDataset, value.reference_dataset_id == ReferenceDataset.id)
        .where(value.microplan_id == microplan_id, value.field == POPULATION)
        .order_by(value.boundary_name, value.boundary_code)
    )
    return [
        _Said(id_, source, year, code, name, parent, int(number), detail, _position(lat, lon), place, gap)
        for id_, source, year, code, name, parent, number, detail, lat, lon, place, gap in session.execute(
            stmt
        )
    ]


def _position(latitude: float | None, longitude: float | None) -> Position | None:
    return None if latitude is None or longitude is None else (latitude, longitude)


def place_villages(session: Session, microplan_id: str) -> None:
    """A village without a position gets the middle of its registered households."""
    stmt = (
        update(Location)
        .where(
            Location.microplan_id == microplan_id,
            Location.level == LocationLevel.SETTLEMENT,
            Location.point.is_(None),
            ReferenceValue.microplan_id == microplan_id,
            ReferenceValue.boundary_code == Location.boundary_code,
            ReferenceValue.point.is_not(None),
        )
        .values(point=ReferenceValue.point, point_source=PointSource.GOLDEN_SET)
    )
    session.execute(stmt.execution_options(synchronize_session=False))


def people_in_plan(session: Session, microplan_id: str) -> dict[str, float]:
    """The plan's own number for each HCM code: villages, health areas and the plan itself."""
    return {code: place.people for code, place in _ours(session, microplan_id).items()}


def _ours(session: Session, microplan_id: str) -> dict[str, _Place]:
    """By HCM code: the villages, the health areas and the plan itself."""
    site = aliased(Location)
    stmt = (
        select(
            Location.id,
            Location.name,
            Location.boundary_code,
            Location.parent_id,
            site.id,
            site.name,
            func.ST_Y(Location.point),
            func.ST_X(Location.point),
            func.coalesce(as_number(LocationValue.final_value), 0),
        )
        .join(site, Location.served_by_id == site.id)
        .outerjoin(
            LocationValue, (LocationValue.location_id == Location.id) & (LocationValue.field == POPULATION)
        )
        .where(Location.microplan_id == microplan_id)
        .order_by(Location.name, Location.id)
    )
    villages = [
        _Village(id_, name, code, area_id or "", site_id, site_name, _position(lat, lon), float(people))
        for id_, name, code, area_id, site_id, site_name, lat, lon, people in session.execute(stmt)
    ]
    above = select(Location.id, Location.boundary_code, Location.parent_id).where(
        Location.microplan_id == microplan_id,
        Location.level.in_([LocationLevel.DISTRICT, LocationLevel.HEALTH_AREA]),
    )
    ours: dict[str, _Place] = {}
    by_area: dict[str, list[_Village]] = defaultdict(list)
    for village in villages:
        by_area[village.area_id].append(village)
        if village.code:
            ours.setdefault(village.code, _Place(village.id)).villages.append(village)
    for id_, code, parent_id in session.execute(above):
        inside = villages if parent_id is None else by_area[id_]
        if code and inside:
            ours.setdefault(code, _Place(id_, is_plan=parent_id is None)).villages.extend(inside)
    return ours


# ---------------------------------------------------------------- compare
def _gap(said: _Said, place: _Place | None) -> float | None:
    """In percent of our number. Empty: the two can't be compared."""
    if place is None or not place.people:
        return None
    if said.source is ReferenceSource.WORLDPOP and place.share_on_map < get_settings().min_share_on_map:
        return None  # WorldPop counts around the villages we can place; the others would look like a gap
    return (said.value - place.people) / place.people * 100


def _save_gaps(session: Session, said: list[_Said], ours: dict[str, _Place]) -> None:
    changed = []
    for s in said:
        place = ours.get(s.code)
        gap = _gap(s, place)
        now = (place.location_id if place else None, None if gap is None else round(gap, 1))
        if now != (s.location_id, s.gap_percent):
            changed.append({"value_id": s.id, "location": now[0], "gap": now[1]})
    if changed:
        stmt = (
            update(ReferenceValue)
            .where(ReferenceValue.id == bindparam("value_id"))
            .values(location_id=bindparam("location"), gap_percent=bindparam("gap"))
        )
        session.connection().execute(stmt, changed)


# ---------------------------------------------------------------- issues
def _in_file_uncounted(
    session: Session, microplan_id: str, said: list[_Said], ours: dict[str, _Place]
) -> dict[str, int]:
    """HCM code -> row of the file, for villages the file has without a number of people."""
    missing = [s for s in said if s.source is ReferenceSource.GOLDEN_SET and s.code not in ours]
    if not missing:
        return {}
    pool = Pool((BoundaryNode(code=s.code, name=s.name, level=SETTLEMENT) for s in missing), SETTLEMENT)
    auto = get_settings().boundary_auto_match
    rows = {}
    for name, row in uncounted_villages(session, microplan_id).items():
        match = match_name(name, pool, auto=auto, suggest=auto)
        if match.status is BoundaryMatchStatus.MATCHED:
            rows[match.candidates[0].node.code] = row
    return rows


def _issues(said: list[_Said], ours: dict[str, _Place], known: _Known) -> list[NewIssue]:
    limit = get_settings().source_gap_percent
    golden = [s for s in said if s.source is ReferenceSource.GOLDEN_SET]
    missing: dict[str | None, list[_Said]] = defaultdict(list)  # by health area
    found = []
    for s in golden:
        place = ours.get(s.code)
        if place is None:
            missing[s.parent_code].append(s)
        elif not place.people or abs(_gap(s, place) or 0) > limit:
            found.append(_village_gap(s, place, limit))
    for area_code, villages in missing.items():
        area = ours.get(area_code) if area_code else None
        if area is None:
            found.append(_area_missing(villages, collects=known.collects))
        else:
            found += [
                _village_missing(s, area, known.uncounted.get(s.code), is_empty=s.code in known.empty)
                for s in villages
            ]
    for s in said:
        area = ours.get(s.code)
        if s.source is ReferenceSource.WORLDPOP and area and abs(_gap(s, area) or 0) > limit:
            inside = [v for villages in missing.values() for v in villages]
            inside = [v for v in inside if area.is_plan or v.parent_code == s.code]
            found.append(_area_gap(s, area, inside, limit))
    return found


def _village_gap(s: _Said, place: _Place, limit: float) -> NewIssue:
    """Only a higher number is suggested: the last campaign may have missed people, but it invented none."""
    ours, gap, village = place.people, _gap(s, place), place.villages[0]
    message = f"{village.name}: {_count(ours)} people in the plan, {_count(s.value)} registered in {s.year}"
    message += f" ({gap:+.1f}%). " if gap is not None else ". "
    fix = None
    if len(place.villages) > 1:
        message += f"The plan has {len(place.villages)} villages with this HCM boundary: check them first."
    elif s.value > ours:
        message += f"Accept to use {_count(s.value)}."
        fix = {"command": "set_override", "location_id": village.id, "field": POPULATION, "value": s.value}
    else:
        message += (
            "The last campaign may have missed people, so check the village before you lower the number."
        )
    return NewIssue(
        type=IssueType.SOURCE_GAP,
        severity=IssueSeverity.WARNING,
        rule=VILLAGE_GAP,
        message=message,
        # With the number: newer data that says something else is a new finding, also after a decision.
        dedupe_key=f"{VILLAGE_GAP}:{village.id}:{POPULATION}:{s.value:g}",
        location_id=village.id,
        field=POPULATION,
        evidence=_evidence(s, ours, gap, limit),
        suggested_fix=fix,
    )


def _village_missing(s: _Said, area: _Place, row: int | None, *, is_empty: bool) -> NewIssue:
    """``row``: where the file has it, without a number of people. ``is_empty``: the field says so."""
    site_id, site_name = _site_for(s, area)
    where, registered = f"{s.name} ({s.detail['health_area']})", f"{_count(s.value)} people registered"
    if row is not None:
        message = (
            f"{where}: row {row} of the file has no population for it. {registered} in {s.year}. "
            f"Accept to add it with this number, served by {site_name}."
        )
    elif is_empty:
        message = (
            f"{where}: {registered} in {s.year}, but the person in the field says that nobody lives there. "
            f"Reject if that is right. Accept to add it with this number, served by {site_name}."
        )
    else:
        message = (
            f"{where}: {registered} in {s.year}, but the plan does not have it. "
            f"Accept to add it, served by {site_name}."
        )
    unknown = [v.name for v in area.villages if v.code is None]
    if unknown and row is None and not is_empty:
        # The same village under another name would be counted twice.
        message += f" First make sure that it is not one of these, which HCM does not know: {some(unknown)}."
    return NewIssue(
        type=IssueType.PROBLEM,
        severity=IssueSeverity.BLOCKING,
        rule=MISSING,
        message=message,
        dedupe_key=f"{MISSING}:{s.code}",
        location_id=area.location_id,
        field=POPULATION,
        evidence=_evidence(s, None, None, None)
        | {"boundary_code": s.code, "not_in_hcm": unknown, "row_in_file": row, "said_empty": is_empty},
        suggested_fix={
            "command": "add_settlement",
            "name": s.name,
            "health_area_id": area.location_id,
            "served_by_id": site_id,
            "population": s.value,
            "boundary_code": s.code,
        },
    )


def _site_for(s: _Said, area: _Place) -> tuple[str, str]:
    """The site of the nearest village in the same health area; without positions, its busiest one."""
    placed = [(v, v.at) for v in area.villages if v.at]
    if s.at and placed:
        here = s.at
        nearest, _ = min(placed, key=lambda item: _distance(here, item[1]))
        return nearest.site_id, nearest.site_name
    return Counter((v.site_id, v.site_name) for v in area.villages).most_common(1)[0][0]


def _distance(a: Position, b: Position) -> float:
    """In degrees of latitude. Good enough to compare places of one health area."""
    return hypot(a[0] - b[0], (a[1] - b[1]) * cos(radians(a[0])))


def _area_missing(villages: list[_Said], *, collects: bool) -> NewIssue:
    """Its file was forgotten, or it is not in this campaign. One question, not one per village."""
    first, people = villages[0], sum(v.value for v in villages)
    name = first.detail["health_area"] or "No health area"
    how = "Accept its answer and build the plan again" if collects else "Upload its file"
    return NewIssue(
        type=IssueType.PROBLEM,
        severity=IssueSeverity.WARNING,
        rule=AREA_MISSING,
        message=(
            f"{name}: the plan has nothing from this health area, but {_count(people)} people in "
            f"{len(villages)} village(s) were registered there in {first.year}. {how} if it is "
            "part of this campaign."
        ),
        dedupe_key=f"{AREA_MISSING}:{first.parent_code}",
        evidence={
            "boundary_code": first.parent_code,
            "people": people,
            "village_count": len(villages),
            "villages": [v.name for v in villages[:SHOWN]],
        },
    )


def _area_gap(s: _Said, area: _Place, missing: list[_Said], limit: float) -> NewIssue:
    """A model, too rough to correct a number with: only a reason to look again."""
    gap = _gap(s, area)
    message = (
        f"{s.name}: the villages add up to {_count(area.people)} people, WorldPop estimates about "
        f"{_count(s.value)} ({gap:+.1f}%). "
    )
    if missing:
        names = [f"{v.name} ({_count(v.value)} people in {v.year})" for v in missing]
        message += f"Not in the plan: {some(names)}."
    elif s.value > area.people:
        message += "Check for missing villages."
    else:
        message += "Check for villages that are counted twice."
    return NewIssue(
        type=IssueType.SOURCE_GAP,
        severity=IssueSeverity.INFO,
        rule=AREA_GAP,
        message=message,
        dedupe_key=f"{AREA_GAP}:{area.location_id}",
        location_id=area.location_id,
        field=POPULATION,
        evidence=_evidence(s, area.people, gap, limit) | {"not_in_the_plan": [v.code for v in missing]},
    )


def _evidence(s: _Said, ours: float | None, gap: float | None, limit: float | None) -> dict[str, Any]:
    return {
        "ours": int(ours) if ours is not None and ours.is_integer() else ours,
        "baseline": {"source": s.source.value, "year": s.year, "value": s.value, **s.detail},
        "gap_percent": None if gap is None else round(gap, 1),
        "threshold_percent": limit,
        "reference_value_id": s.id,
    }


def _count(people: float) -> str:
    return f"{people:,.0f}"
