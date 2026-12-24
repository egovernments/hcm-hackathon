"""Bring the buildings of the plan's area into the database (docs/database.md, Ch 10.9).

Like WorldPop: the file lies on the server, a plan has it switched on or not, and it is read again when the
plan is built and when positions or outlines are loaded.
"""

from __future__ import annotations

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.adapters.db.models import (
    BuildingStatus,
    IssueSeverity,
    IssueType,
    Microplan,
    ReferenceDataset,
    ReferenceSource,
)
from app.adapters.geo import Box, Roof, RoofSource
from app.core.config import Settings, get_settings
from app.domain.actor import Actor
from app.services.boundary_matching.names import SETTLEMENT
from app.services.history.change_log import record
from app.services.issues.commands import NewIssue, sync_issues
from app.services.outside_data.checks import place_villages
from app.services.outside_data.compare import find_dataset
from app.services.planning.rates import add_rates
from app.utils.ids import row_id

NOT_READ = "buildings_not_read"
SITE_REACH = "site_reach_km"
PEOPLE_PER_BUILDING = "people_per_building"

TOO_SMALL, UNCERTAIN = "too_small", "uncertain"


def is_switched_on(plan: Microplan) -> bool:
    return ReferenceSource.BUILDINGS in plan.reference_sources


def add_building_rates(session: Session, microplan_id: str) -> None:
    """Rates like the others: the user can change them, the reach also per health area."""
    settings = get_settings()
    rates = [
        (SITE_REACH, settings.site_reach_km, "km", "Straight line; people further away are out of reach"),
        (PEOPLE_PER_BUILDING, settings.people_per_building, "people", "Only to say how large a gap may be"),
    ]
    add_rates(
        session,
        microplan_id,
        [
            {"key": key, "value": value, "unit": unit, "category": "coverage", "note": note}
            for key, value, unit, note in rates
        ],
    )


def refresh_buildings(session: Session, plan: Microplan, roofs: RoofSource | None) -> None:
    """Read them again for the area as it is known now. The plan is built and locked."""
    old = find_dataset(session, plan.id, ReferenceSource.BUILDINGS)
    if old is not None:
        session.delete(old)
        session.flush()
    problem = None
    if is_switched_on(plan):
        add_building_rates(session, plan.id)
        problem = _read(session, plan, roofs) if roofs else "this server has no file with buildings any more"
    sync_issues(session, plan.id, [_not_read(problem)] if problem else [], rules=(NOT_READ,))


def _read(session: Session, plan: Microplan, roofs: RoofSource) -> str | None:
    """Returns what went wrong, for the user."""
    settings = get_settings()
    place_villages(session, plan.id)
    village_type = (plan.level_map or {}).get(SETTLEMENT, "")
    region = _region(session, plan, village_type, settings.village_radius_km * 1000)
    if region is None:
        return "no village has a position or an outline yet, so it is not known where to look"
    area, box = region
    found = _inside(roofs, box, settings)
    if found is None:
        return f"there are more than {settings.max_buildings:,} buildings around the villages"
    dataset = ReferenceDataset(
        id=row_id("ds"),
        microplan_id=plan.id,
        source=ReferenceSource.BUILDINGS,
        label=settings.buildings_label,
        data_year=roofs.year,
        record_count=0,
        sha256=roofs.sha256,
        licence=settings.buildings_licence,
        loaded_by=Actor.system().id,
    )
    session.add(dataset)
    session.flush()
    dataset.record_count, dataset.skipped = _save(
        session, dataset, area=area, found=found, village_type=village_type, settings=settings
    )
    if not dataset.record_count:
        session.delete(dataset)
        session.flush()
        return "the file on this server has no building in the area of this plan"
    session.flush()
    record(
        session,
        plan.id,
        Actor.system(),
        "read_buildings",
        target_table="reference_dataset",
        target_id=dataset.id,
        after=f"{dataset.record_count} buildings",
        payload={"skipped": dataset.skipped, "sha256": dataset.sha256},
    )
    return None


def _not_read(problem: str) -> NewIssue:
    return NewIssue(
        type=IssueType.INFO,
        severity=IssueSeverity.WARNING,
        rule=NOT_READ,
        message=f"The plan could not be checked against buildings: {problem}.",
        dedupe_key=NOT_READ,
        evidence={"problem": problem},
    )


# ---------------------------------------------------------------- where to look
# The outline of the plan's own area; without it, everything between its villages. A village without an
# outline is a circle around its position, also if only the last campaign knows it.
_REGION = text("""
WITH ours AS (
    SELECT s.boundary_code, s.shape, s.path ->> :village_type AS village
    FROM boundary_shape s JOIN reference_dataset d ON d.id = s.reference_dataset_id
    WHERE d.microplan_id = :plan AND s.path IS NOT NULL
), circles AS (
    SELECT ST_Union(ST_Buffer(point::geography, :radius)::geometry) AS shape
    FROM (
        SELECT boundary_code, point FROM location WHERE microplan_id = :plan AND level = 'settlement'
        UNION ALL
        SELECT boundary_code, point FROM reference_value WHERE microplan_id = :plan
    ) AS village
    WHERE point IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM ours WHERE ours.village = village.boundary_code)
), area AS (
    SELECT ST_Union(part) AS shape  -- over rows, because ST_Union(shape, NULL) is NULL
    FROM (
        SELECT shape AS part FROM circles
        UNION ALL
        SELECT coalesce(
            (SELECT shape FROM ours WHERE boundary_code = :area_code),
            ST_ConvexHull(ST_Collect(
                (SELECT ST_Collect(shape) FROM ours WHERE village IS NOT NULL), (SELECT shape FROM circles)
            ))
        )
    ) AS parts
)
SELECT ST_AsEWKB(shape), ST_YMin(shape), ST_XMin(shape), ST_YMax(shape), ST_XMax(shape) FROM area
""")


def _region(session: Session, plan: Microplan, village_type: str, radius: float) -> tuple[bytes, Box] | None:
    """None: nobody has said where any village is."""
    values = {
        "plan": plan.id,
        "area_code": plan.boundary_code,
        "village_type": village_type,
        "radius": radius,
    }
    area, *box = session.execute(_REGION, values).one()
    return None if area is None else (bytes(area), Box(*box))


def _inside(roofs: RoofSource, box: Box, settings: Settings) -> list[Roof] | None:
    """None: too many. Those that will be left out are not held against the plan."""
    found, usable = [], 0
    for roof in roofs.inside(box):
        found.append(roof)
        usable += _why_not(roof, settings) is None
        if usable > settings.max_buildings:
            return None
    return found


def _why_not(roof: Roof, settings: Settings) -> str | None:
    if roof.confidence is not None and roof.confidence < settings.buildings_min_confidence:
        return UNCERTAIN
    return TOO_SMALL if roof.area_m2 < settings.buildings_min_area_m2 else None


# ---------------------------------------------------------------- write
# An outline of ours before one of a neighbour, a smaller one before a larger one. The outlines of a health
# area or the district are nobody's home.
_SAVE = text("""
WITH found AS MATERIALIZED (
    SELECT ST_SetSRID(ST_MakePoint(longitude, latitude), 4326) AS point, area_m2, confidence, why_not
    FROM unnest(
        CAST(:latitudes AS float8[]), CAST(:longitudes AS float8[]), CAST(:areas AS float8[]),
        CAST(:confidences AS float8[]), CAST(:why_not AS text[])
    ) AS f (latitude, longitude, area_m2, confidence, why_not)
), inside AS MATERIALIZED (
    SELECT * FROM found WHERE ST_Covers(ST_GeomFromEWKB(:area), point)
), homes AS MATERIALIZED (
    SELECT s.boundary_code, s.shape, s.path IS NULL AS is_neighbour, ST_Area(s.shape) AS size
    FROM boundary_shape s JOIN reference_dataset d ON d.id = s.reference_dataset_id
    WHERE d.microplan_id = :plan AND (s.path IS NULL OR s.path ->> :village_type IS NOT NULL)
), saved AS (
    INSERT INTO building (reference_dataset_id, point, area_m2, confidence, shape_code, status)
    SELECT :dataset, i.point, i.area_m2, i.confidence, home.boundary_code, :status
    FROM inside i LEFT JOIN LATERAL (
        SELECT h.boundary_code FROM homes h
        WHERE ST_Covers(h.shape, i.point)
        ORDER BY h.is_neighbour, h.size, h.boundary_code LIMIT 1
    ) AS home ON true
    WHERE i.why_not IS NULL
    RETURNING 1
)
SELECT 'saved', count(*) FROM saved
UNION ALL
SELECT why_not, count(*) FROM inside WHERE why_not IS NOT NULL GROUP BY why_not
""")


def _save(
    session: Session,
    dataset: ReferenceDataset,
    *,
    area: bytes,
    found: list[Roof],
    village_type: str,
    settings: Settings,
) -> tuple[int, dict[str, int]]:
    """Returns how many are used, and how many in the area are not."""
    values = {
        "latitudes": [r.latitude for r in found],
        "longitudes": [r.longitude for r in found],
        "areas": [r.area_m2 for r in found],
        "confidences": [r.confidence for r in found],
        "why_not": [_why_not(r, settings) for r in found],
        "area": area,
        "plan": dataset.microplan_id,
        "village_type": village_type,
        "dataset": dataset.id,
        "status": BuildingStatus.GAP.value,  # until the check says whose it is
    }
    counts = {what: number for what, number in session.execute(_SAVE, values)}
    return counts.pop("saved"), counts
