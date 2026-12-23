"""What the map shows (docs/database.md, Ch 10.9)."""

from __future__ import annotations

import json
from dataclasses import dataclass
from math import cos, radians
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.adapters.db.models import (
    BoundaryShape,
    Building,
    BuildingStatus,
    Location,
    LocationLevel,
    Microplan,
    ReferenceDataset,
    ReferenceSource,
)
from app.adapters.geo.population import METRES_PER_DEGREE
from app.core.errors import ConflictError
from app.services.boundary_matching.names import SETTLEMENT
from app.services.buildings.load import is_switched_on
from app.services.outside_data.compare import find_dataset
from app.services.planning.commands import get_location

STATUSES = [status.value for status in BuildingStatus]


@dataclass(frozen=True)
class BuildingsView:
    is_on: bool
    dataset: ReferenceDataset | None  # empty: off, not built yet, or not read (then an issue says why)
    counts: dict[str, int]  # every building once, by status
    villages_without_buildings: list[str]  # wrong position, or the buildings were read before it was set


@dataclass(frozen=True)
class MapPoints:
    total: int  # also those after ``limit``
    statuses: list[str]
    points: list[tuple[float, float, int]]  # latitude, longitude, number of the status


def buildings_view(session: Session, plan: Microplan) -> BuildingsView:
    dataset = find_dataset(session, plan.id, ReferenceSource.BUILDINGS)
    if dataset is None:
        return BuildingsView(is_switched_on(plan), None, dict.fromkeys(STATUSES, 0), [])
    counts = (
        select(Building.status, func.count())
        .where(Building.reference_dataset_id == dataset.id)
        .group_by(Building.status)
    )
    empty = (
        select(Location.name)
        .where(
            Location.microplan_id == plan.id,
            Location.level == LocationLevel.SETTLEMENT,
            ~select(Building.id).where(Building.location_id == Location.id).exists(),
        )
        .order_by(Location.name, Location.id)
    )
    found = {BuildingStatus(status).value: number for status, number in session.execute(counts)}
    return BuildingsView(
        is_on=True,
        dataset=dataset,
        counts=dict.fromkeys(STATUSES, 0) | found,
        villages_without_buildings=list(session.scalars(empty)),
    )


@dataclass(frozen=True)
class Outline:
    boundary_code: str
    name: str
    in_plan: bool
    is_village: bool  # else a health area or the district. False too: not matched yet, or outside the plan
    shape: dict[str, Any]  # a GeoJSON MultiPolygon, to look at: corners closer than 5 m are left out


def outlines(session: Session, plan: Microplan) -> list[Outline]:
    simple = func.ST_SimplifyPreserveTopology(BoundaryShape.shape, 0.00005)
    shape = func.ST_AsGeoJSON(func.ST_Multi(simple), 5)  # one part alone would come out as a Polygon
    stmt = (
        select(BoundaryShape.boundary_code, BoundaryShape.boundary_name, BoundaryShape.path, shape)
        .join(ReferenceDataset, BoundaryShape.reference_dataset_id == ReferenceDataset.id)
        .where(ReferenceDataset.microplan_id == plan.id)
        .order_by(BoundaryShape.boundary_code)
    )
    village = (plan.level_map or {}).get(SETTLEMENT, "")
    return [
        Outline(code, name, path is not None, bool(path and path.get(village)), json.loads(geometry))
        for code, name, path, geometry in session.execute(stmt)
    ]


def map_points(
    session: Session, plan: Microplan, *, around: str | None = None, km: float, offset: int = 0, limit: int
) -> MapPoints:
    """``around``: the surroundings of one place. The colours are still those of the whole plan."""
    dataset = find_dataset(session, plan.id, ReferenceSource.BUILDINGS)
    if dataset is None:
        return MapPoints(0, STATUSES, [])
    here = Building.reference_dataset_id == dataset.id
    if around is not None:
        latitude, longitude = _middle(session, get_location(session, plan.id, around))
        up = km * 1000 / METRES_PER_DEGREE
        side = up / max(cos(radians(latitude)), 0.01)
        box = func.ST_MakeEnvelope(longitude - side, latitude - up, longitude + side, latitude + up, 4326)
        here &= func.ST_Covers(box, Building.point)
    total = session.scalar(select(func.count()).select_from(Building).where(here)) or 0
    rows = session.execute(
        select(func.ST_Y(Building.point), func.ST_X(Building.point), Building.status)
        .where(here)
        .order_by(Building.id)
        .offset(offset)
        .limit(limit)
    )
    number = {status: n for n, status in enumerate(STATUSES)}
    return MapPoints(total, STATUSES, [(lat, lon, number[status]) for lat, lon, status in rows])


def _middle(session: Session, place: Location) -> tuple[float, float]:
    roofs = (
        select(func.ST_Centroid(func.ST_Collect(Building.point)))
        .where(Building.location_id == func.coalesce(Location.located_in_id, Location.id))
        .scalar_subquery()
    )
    point = func.coalesce(Location.point, roofs)  # we may know only the outline of a village
    stmt = select(func.ST_Y(point), func.ST_X(point)).where(Location.id == place.id)
    latitude, longitude = session.execute(stmt).one()
    if latitude is None:
        raise ConflictError(f"nobody has said where {place.name} is")
    return latitude, longitude
