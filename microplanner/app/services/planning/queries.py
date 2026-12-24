"""What the plan screens show: totals, places, numbers with their proof, rates (docs/database.md, Ch 7-9)."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from sqlalchemy import Row, Select, case, func, select
from sqlalchemy.orm import Session, aliased

from app.adapters.db.models import (
    ChangeLog,
    FileSheet,
    Location,
    LocationLevel,
    LocationValue,
    Microplan,
    MicroplanStatus,
    PlanAssumption,
    SheetRow,
    UploadedFile,
)
from app.core.errors import NotFoundError
from app.services.mapping.sheets import plan_profile
from app.services.planning.extras import Extras, extras_of
from app.services.planning.rates import rate_rows
from app.services.planning.store import as_number

BUILD = "create_plan_from_ingest"  # the command in the history
BUILT = (MicroplanStatus.ISSUE_REVIEW, MicroplanStatus.FINAL)


@dataclass(frozen=True)
class Total:
    field: str
    label: str
    unit: str | None
    value: float


@dataclass(frozen=True)
class AreaTotals:
    location_id: str
    name: str
    boundary_code: str | None
    values: dict[str, float]


@dataclass(frozen=True)
class FirstPlan:
    """The plan as the files gave it, before anybody changed it."""

    places: dict[str, int]
    totals: dict[str, float]  # by field


@dataclass(frozen=True)
class PlanView:
    status: MicroplanStatus
    is_current: bool  # False: never built, or the mapping was opened again after the last build
    places: dict[str, int]  # by level
    totals: list[Total]
    areas: list[AreaTotals]
    first: FirstPlan | None  # empty: not built yet, or by a version that did not write it down


@dataclass(frozen=True)
class PlaceRow:
    place: Location
    parent_name: str | None
    site_name: str | None  # who delivers to this village
    latitude: float | None
    longitude: float | None
    values: list[LocationValue]
    extras: Extras  # columns of the files the user keeps (Ch 4.3)


@dataclass(frozen=True)
class Cell:
    """Where a file value stands."""

    file: str
    sheet: str
    cell: str  # "D4"
    text: Any  # as written there


@dataclass(frozen=True)
class PlaceDetail:
    row: PlaceRow
    cells: dict[str, Cell]  # by field


@dataclass(frozen=True)
class RateRow:
    rate: PlanAssumption
    location_name: str | None  # None: the rate of the whole plan


def plan_view(session: Session, plan: Microplan) -> PlanView:
    counts = select(Location.level, func.count()).where(Location.microplan_id == plan.id)
    # A sum of days or percentages says nothing, so the template can leave a measure out.
    measures = [m for m in plan_profile(session, plan).measures if m.get("total", True)]
    fields = [m["field"] for m in measures]
    by_area = _sums_by_area(session, plan.id, fields, {m["field"]: m["level"] for m in measures})
    areas = session.execute(
        select(Location.id, Location.name, Location.boundary_code)
        .where(Location.id.in_(by_area))
        .order_by(Location.name, Location.id)
    )
    return PlanView(
        status=plan.status,
        is_current=plan.status in BUILT,
        places={
            LocationLevel(level).value: n for level, n in session.execute(counts.group_by(Location.level))
        },
        totals=[
            Total(m["field"], m["label"], m.get("unit"), sum(a.get(m["field"], 0) for a in by_area.values()))
            for m in measures
        ],
        areas=[AreaTotals(id_, name, code, by_area[id_]) for id_, name, code in areas],
        first=_first_plan(session, plan.id),
    )


def plan_totals(session: Session, plan: Microplan) -> dict[str, float]:
    return {total.field: total.value for total in plan_view(session, plan).totals}


def _first_plan(session: Session, microplan_id: str) -> FirstPlan | None:
    """As the user saw it first: with the area types, which are worked out right after the build."""
    stmt = (
        select(ChangeLog.seq, ChangeLog.payload)
        .where(
            ChangeLog.microplan_id == microplan_id,
            ChangeLog.command == BUILD,
            ChangeLog.payload.has_key("totals"),
        )
        .order_by(ChangeLog.seq)
        .limit(1)
    )
    built = session.execute(stmt).first()
    if built is None:
        return None
    with_area_types = session.scalar(
        select(ChangeLog.payload["totals"]).where(
            ChangeLog.microplan_id == microplan_id,
            ChangeLog.payload["after_seq"].as_integer() == built.seq,
            ChangeLog.payload.has_key("totals"),
        )
    )
    return FirstPlan(built.payload["places"], with_area_types or built.payload["totals"])


def _sums_by_area(
    session: Session, microplan_id: str, fields: list[str], level_of: dict[str, str]
) -> dict[str, dict[str, float]]:
    """Per health area. Villages or sites, as the template says; never both, that would count twice."""
    number = as_number(LocationValue.final_value)
    stmt = (
        select(Location.parent_id, Location.level, LocationValue.field, func.sum(number))
        .join(LocationValue, LocationValue.location_id == Location.id)
        .where(Location.microplan_id == microplan_id, LocationValue.field.in_(fields))
        .group_by(Location.parent_id, Location.level, LocationValue.field)
    )
    sums: dict[str, dict[str, float]] = defaultdict(dict)
    for area_id, level, field, total in session.execute(stmt):
        is_site = level_of[field] == "delivery_point"
        if area_id is not None and (level is LocationLevel.SITE) == is_site:
            sums[area_id][field] = total or 0
    return sums


def places_query(microplan_id: str) -> Select[Location, str, str, Any, Any]:
    """From the top of the plan down: place, parent name, site name, latitude, longitude."""
    parent, site = aliased(Location), aliased(Location)
    return (
        select(Location, parent.name, site.name, func.ST_Y(Location.point), func.ST_X(Location.point))
        .outerjoin(parent, Location.parent_id == parent.id)
        .outerjoin(site, Location.served_by_id == site.id)
        .where(Location.microplan_id == microplan_id)
        .order_by(
            case({level.value: n for n, level in enumerate(LocationLevel)}, value=Location.level),
            parent.name,
            site.name,
            Location.name,
            Location.id,
        )
    )


def list_places(
    session: Session,
    microplan_id: str,
    *,
    level: LocationLevel | None = None,
    parent_id: str | None = None,
    served_by_id: str | None = None,
    offset: int = 0,
    limit: int,
) -> list[PlaceRow]:
    """From the top of the plan down, with the numbers of each place."""
    stmt = places_query(microplan_id).offset(offset).limit(limit)
    if level is not None:
        stmt = stmt.where(Location.level == level)
    if parent_id is not None:
        stmt = stmt.where(Location.parent_id == parent_id)
    if served_by_id is not None:
        stmt = stmt.where(Location.served_by_id == served_by_id)
    return _with_values(session, session.execute(stmt).all())


def place_detail(session: Session, microplan_id: str, location_id: str) -> PlaceDetail:
    rows = _with_values(
        session, session.execute(places_query(microplan_id).where(Location.id == location_id)).all()
    )
    if not rows:
        raise NotFoundError(f"location {location_id!r} not found in this plan")
    cells = session.execute(
        select(
            LocationValue.field,
            LocationValue.source_column,
            SheetRow.row_number,
            SheetRow.raw_cells[LocationValue.source_column],
            FileSheet.sheet_name,
            UploadedFile.original_name,
        )
        .join(SheetRow, LocationValue.source_row_id == SheetRow.id)
        .join(FileSheet, SheetRow.file_sheet_id == FileSheet.id)
        .join(UploadedFile, FileSheet.uploaded_file_id == UploadedFile.id)
        .where(LocationValue.location_id == location_id)
    )
    return PlaceDetail(
        rows[0],
        {
            field: Cell(file, sheet, f"{column}{row_number}", text)
            for field, column, row_number, text, sheet, file in cells
        },
    )


def _with_values(session: Session, rows: Sequence[Row[Location, str, str, Any, Any]]) -> list[PlaceRow]:
    values: dict[str, list[LocationValue]] = defaultdict(list)
    values_of = [row[0].id for row in rows]
    stmt = select(LocationValue).where(LocationValue.location_id.in_(values_of)).order_by(LocationValue.field)
    for value in session.scalars(stmt, execution_options={"populate_existing": True}):
        values[value.location_id].append(value)
    extras = extras_of(session, rows[0][0].microplan_id, values_of) if rows else {}
    return [
        PlaceRow(place, parent, site, latitude, longitude, values[place.id], extras.get(place.id, {}))
        for place, parent, site, latitude, longitude in rows
    ]


def list_rates(session: Session, microplan_id: str) -> list[RateRow]:
    """The value for the whole plan first, then those of single health areas."""
    rates = rate_rows(session, microplan_id)
    areas = [r.location_id for r in rates if r.location_id]
    found = session.execute(select(Location.id, Location.name).where(Location.id.in_(areas)))
    names: dict[str | None, str] = {}
    names.update((id_, name) for id_, name in found)
    return [RateRow(r, names.get(r.location_id)) for r in rates]
