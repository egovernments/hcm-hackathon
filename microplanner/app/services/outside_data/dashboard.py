"""The districts overview: every source next to the plan, one row per health area (docs/database.md, 10.12).

Reads only. Every number is already in the database: the plan's sums (Ch 8), last campaign's households and
WorldPop (``reference_value``, Ch 10.6), the buildings (``building``, Ch 10.9), the open issues (Ch 11).
This adds them up per health area, and says which areas need someone first.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from enum import StrEnum

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from app.adapters.db.models import (
    Building,
    BuildingStatus,
    Issue,
    IssueSeverity,
    IssueStatus,
    Location,
    LocationLevel,
    Microplan,
    ReferenceDataset,
    ReferenceSource,
    ReferenceValue,
)
from app.core.config import get_settings
from app.services.buildings.load import PEOPLE_PER_BUILDING
from app.services.outside_data.compare import POPULATION, find_dataset
from app.services.planning.queries import plan_view
from app.services.planning.rates import RateBook

# A building in a village of the plan: it belongs to that village's health area.
IN_PLAN = (BuildingStatus.COVERED, BuildingStatus.TOO_FAR, BuildingStatus.SITE_UNKNOWN)


class Attention(StrEnum):
    """Which areas someone should look at first."""

    ACT = "act"  # something must be decided, or villages are missing
    CHECK = "check"  # a source says something else, or many people are far from their site
    FINE = "fine"


@dataclass(frozen=True)
class Source:
    """One outside number next to the plan's. ``gap_percent``: of the plan's number."""

    value: float
    gap_percent: float | None


@dataclass(frozen=True)
class Gap:
    source: str  # last campaign, WorldPop or buildings
    percent: float  # of the plan's number


@dataclass
class AreaFigures:
    """One health area, or the whole plan (``location_id`` empty)."""

    location_id: str | None
    name: str
    boundary_code: str | None
    villages: int = 0
    sites: int = 0
    people: float = 0  # the plan's
    registered: Source | None = None  # last campaign's households; empty: none loaded
    villages_missing: int = 0  # last campaign reached them, the plan does not have them
    people_missing: float = 0
    worldpop: Source | None = None  # empty: no WorldPop on the server, or too few villages on the map
    buildings: int | None = None  # in villages of the plan; empty: buildings are switched off
    building_people: Source | None = None  # buildings x people per building
    in_reach: float | None = None  # share of those buildings whose site is in reach; empty: not known
    buildings_by_status: dict[str, int] = field(default_factory=dict)
    open_issues: dict[str, int] = field(default_factory=dict)  # by severity
    largest_gap: Gap | None = None  # to the source that differs most; empty: nothing to compare with
    attention: Attention = Attention.FINE
    reasons: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class Dashboard:
    is_built: bool
    sources: list[str]  # what was loaded: hcm_golden_set, worldpop, google_open_buildings
    gap_limit_percent: float  # MP_SOURCE_GAP_PERCENT: a larger difference needs a look
    total: AreaFigures
    areas: list[AreaFigures]  # the largest gap first; without one those that need someone first, then by name


def dashboard_view(session: Session, plan: Microplan) -> Dashboard:
    settings = get_settings()
    view = plan_view(session, plan)
    areas = {
        a.location_id: AreaFigures(a.location_id, a.name, a.boundary_code, people=a.values.get(POPULATION, 0))
        for a in view.areas
    }
    total = AreaFigures(None, plan.boundary_name, plan.boundary_code)
    total.people = sum(a.people for a in areas.values())
    _count_places(session, plan.id, areas, total)
    by_code = {a.boundary_code: a for a in areas.values() if a.boundary_code}
    sources: list[str] = []
    for source in (ReferenceSource.GOLDEN_SET, ReferenceSource.WORLDPOP):
        dataset = find_dataset(session, plan.id, source)
        if dataset is not None:
            sources.append(source.value)
            if source is ReferenceSource.GOLDEN_SET:
                _registered(session, dataset, by_code, total)
            else:
                _worldpop(session, dataset, by_code, plan.boundary_code, total)
    buildings = find_dataset(session, plan.id, ReferenceSource.BUILDINGS)
    if buildings is not None:
        sources.append(ReferenceSource.BUILDINGS.value)
        _buildings(session, plan.id, buildings, areas, total)
    _issues(session, plan.id, areas, total)
    for figures in [*areas.values(), total]:
        _attention(figures, settings.source_gap_percent, settings.min_site_coverage)
    order = {Attention.ACT: 0, Attention.CHECK: 1, Attention.FINE: 2}
    return Dashboard(
        is_built=view.is_current,
        sources=sources,
        gap_limit_percent=settings.source_gap_percent,
        total=total,
        areas=sorted(
            areas.values(),
            key=lambda a: (-abs(a.largest_gap.percent) if a.largest_gap else 1, order[a.attention], a.name),
        ),
    )


def _gap(value: float, ours: float) -> float | None:
    """In percent of our number, as the comparison works it out (Ch 10.6)."""
    return round((value - ours) / ours * 100, 1) if ours else None


def _count_places(
    session: Session, microplan_id: str, areas: dict[str, AreaFigures], total: AreaFigures
) -> None:
    stmt = (
        select(Location.parent_id, Location.level, func.count())
        .where(
            Location.microplan_id == microplan_id,
            Location.level.in_([LocationLevel.SETTLEMENT, LocationLevel.SITE]),
        )
        .group_by(Location.parent_id, Location.level)
    )
    for area_id, level, n in session.execute(stmt):
        for figures in filter(None, [areas.get(area_id or ""), total]):
            if level is LocationLevel.SETTLEMENT:
                figures.villages += n
            else:
                figures.sites += n


def _registered(
    session: Session, dataset: ReferenceDataset, by_code: dict[str, AreaFigures], total: AreaFigures
) -> None:
    """Every HCM village with registered households, added up by its health area (``parent_code``)."""
    stmt = (
        select(
            ReferenceValue.parent_code,
            func.sum(ReferenceValue.value),
            func.count().filter(ReferenceValue.location_id.is_(None)),
            func.coalesce(func.sum(ReferenceValue.value).filter(ReferenceValue.location_id.is_(None)), 0),
        )
        .where(ReferenceValue.reference_dataset_id == dataset.id, ReferenceValue.field == POPULATION)
        .group_by(ReferenceValue.parent_code)
    )
    # Keyed by the area's id; the whole plan has none.
    figures_of = {f.location_id or "": f for f in [total, *by_code.values()]}
    sums: dict[str, list[float]] = defaultdict(lambda: [0.0, 0.0, 0.0])  # people, villages and people missing
    for code, people, missing, missing_people in session.execute(stmt):
        for figures in filter(None, [by_code.get(code or ""), total]):
            numbers = sums[figures.location_id or ""]
            numbers[0] += people
            numbers[1] += missing
            numbers[2] += missing_people
    for key, (registered, villages_missing, people_missing) in sums.items():
        figures = figures_of[key]
        figures.registered = Source(registered, _gap(registered, figures.people))
        figures.villages_missing = int(villages_missing)
        figures.people_missing = people_missing


def _worldpop(
    session: Session,
    dataset: ReferenceDataset,
    by_code: dict[str, AreaFigures],
    plan_code: str,
    total: AreaFigures,
) -> None:
    """The values the comparison stored for each health area and the plan, with their gap (Ch 10.8)."""
    stmt = select(ReferenceValue.boundary_code, ReferenceValue.value, ReferenceValue.gap_percent).where(
        ReferenceValue.reference_dataset_id == dataset.id, ReferenceValue.field == POPULATION
    )
    for code, value, gap in session.execute(stmt):
        # A plan of one health area is both: the value belongs to the plan and to the area.
        for figures in filter(None, [total if code == plan_code else None, by_code.get(code or "")]):
            figures.worldpop = Source(value, gap)


def _buildings(
    session: Session,
    microplan_id: str,
    dataset: ReferenceDataset,
    areas: dict[str, AreaFigures],
    total: AreaFigures,
) -> None:
    """A building in a village of the plan counts for its health area; the others only for the plan."""
    stmt = (
        select(Location.parent_id, Building.status, func.count())
        .outerjoin(Location, Building.location_id == Location.id)
        .where(Building.reference_dataset_id == dataset.id)
        .group_by(Location.parent_id, Building.status)
    )
    for figures in [*areas.values(), total]:
        figures.buildings = 0
    for area_id, raw, n in session.execute(stmt):
        status = BuildingStatus(raw)
        area = areas.get(area_id or "") if status in IN_PLAN else None
        for figures in filter(None, [area, total]):
            figures.buildings_by_status[status.value] = figures.buildings_by_status.get(status.value, 0) + n
            if status in IN_PLAN:
                figures.buildings = (figures.buildings or 0) + n
    rates = RateBook.load(session, microplan_id)
    for figures in [*areas.values(), total]:
        per_building = rates.at(figures.location_id).get(PEOPLE_PER_BUILDING)
        if per_building is not None and figures.buildings:
            people = figures.buildings * per_building
            figures.building_people = Source(round(people), _gap(people, figures.people))
        covered = figures.buildings_by_status.get(BuildingStatus.COVERED.value, 0)
        too_far = figures.buildings_by_status.get(BuildingStatus.TOO_FAR.value, 0)
        if covered + too_far:
            figures.in_reach = round(covered / (covered + too_far), 3)


def _issues(session: Session, microplan_id: str, areas: dict[str, AreaFigures], total: AreaFigures) -> None:
    """An issue about a village or a site counts for its health area; one about the plan only for the plan."""
    area_of = case((Location.level == LocationLevel.HEALTH_AREA, Location.id), else_=Location.parent_id)
    stmt = (
        select(area_of, Issue.severity, func.count())
        .outerjoin(Location, Issue.location_id == Location.id)
        .where(Issue.microplan_id == microplan_id, Issue.status == IssueStatus.OPEN)
        .group_by(area_of, Issue.severity)
    )
    for area_id, severity, n in session.execute(stmt):
        key = IssueSeverity(severity).value
        for figures in filter(None, [areas.get(area_id or ""), total]):
            figures.open_issues[key] = figures.open_issues.get(key, 0) + n


def _gaps(figures: AreaFigures) -> list[Gap]:
    sources = {
        "last campaign": figures.registered,
        "WorldPop": figures.worldpop,
        "buildings": figures.building_people,
    }
    return [Gap(name, s.gap_percent) for name, s in sources.items() if s and s.gap_percent is not None]


def _attention(figures: AreaFigures, gap_limit: float, min_in_reach: float) -> None:
    """The same limits as the issues (MP_SOURCE_GAP_PERCENT, MP_MIN_SITE_COVERAGE), so both always agree."""
    act, check = [], []
    blocking = figures.open_issues.get(IssueSeverity.BLOCKING.value, 0)
    if blocking:
        act.append(f"{blocking} to decide")
    if figures.villages_missing:
        act.append(f"{figures.villages_missing} village(s) of the last campaign missing")
    gaps = _gaps(figures)
    figures.largest_gap = max(gaps, key=lambda gap: abs(gap.percent), default=None)
    check += [f"{gap.source} {gap.percent:+.1f}%" for gap in gaps if abs(gap.percent) > gap_limit]
    if figures.in_reach is not None and figures.in_reach < min_in_reach:
        check.append(f"{figures.in_reach:.0%} of the buildings in reach of their site")
    warnings = figures.open_issues.get(IssueSeverity.WARNING.value, 0)
    if warnings:
        check.append(f"{warnings} warning(s)")
    figures.attention = Attention.ACT if act else Attention.CHECK if check else Attention.FINE
    figures.reasons = act + check
