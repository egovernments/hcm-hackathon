"""What the comparison screen shows (docs/database.md, Ch 10.11)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session, aliased

from app.adapters.db.models import (
    Location,
    LocationLevel,
    LocationValue,
    ReferenceDataset,
    ReferenceSource,
    ReferenceValue,
)
from app.services.outside_data.checks import people_in_plan
from app.services.planning.store import as_number


@dataclass(frozen=True)
class ComparisonRow:
    source: ReferenceSource
    data_year: int
    boundary_code: str
    boundary_name: str
    location_id: str | None  # empty: the plan does not have this place
    location_name: str | None
    field: str
    value: float
    gap_percent: float | None
    method: str
    detail: dict[str, Any]
    plan_value: float | None  # the plan's own number; empty: the plan does not have this place


def list_datasets(session: Session, microplan_id: str) -> list[ReferenceDataset]:
    stmt = select(ReferenceDataset).where(ReferenceDataset.microplan_id == microplan_id)
    return list(session.scalars(stmt.order_by(ReferenceDataset.source)))


def list_comparisons(
    session: Session, microplan_id: str, *, source: ReferenceSource | None = None, offset: int = 0, limit: int
) -> list[ComparisonRow]:
    """What the plan does not have first, then the largest differences."""
    value = ReferenceValue
    stmt = (
        select(
            ReferenceDataset.source,
            ReferenceDataset.data_year,
            value.boundary_code,
            value.boundary_name,
            value.location_id,
            Location.name,
            value.field,
            value.value,
            value.gap_percent,
            value.method,
            value.detail,
        )
        .join(ReferenceDataset, value.reference_dataset_id == ReferenceDataset.id)
        .outerjoin(Location, value.location_id == Location.id)
        .where(value.microplan_id == microplan_id)
        .order_by(
            value.location_id.is_not(None),
            func.abs(value.gap_percent).desc().nulls_last(),
            value.boundary_code,
            ReferenceDataset.source,
        )
        .offset(offset)
        .limit(limit)
    )
    if source is not None:
        stmt = stmt.where(ReferenceDataset.source == source)
    ours = people_in_plan(session, microplan_id)
    return [ComparisonRow(*row, plan_value=ours.get(row.boundary_code)) for row in session.execute(stmt)]


@dataclass(frozen=True)
class WithoutPastData:
    location_id: str
    name: str
    health_area: str
    boundary_code: str | None  # empty: HCM does not have this village
    population: float | None


def list_without_past_data(session: Session, microplan_id: str) -> list[WithoutPastData]:
    """The villages of the plan that the last campaign says nothing about. All of them if none is loaded."""
    area, people = aliased(Location), aliased(LocationValue)
    registered = (
        select(ReferenceValue.id)
        .join(ReferenceDataset, ReferenceValue.reference_dataset_id == ReferenceDataset.id)
        .where(
            ReferenceValue.microplan_id == microplan_id,
            ReferenceDataset.source == ReferenceSource.GOLDEN_SET,
            ReferenceValue.boundary_code == Location.boundary_code,
        )
    )
    stmt = (
        select(Location.id, Location.name, area.name, Location.boundary_code, as_number(people.final_value))
        .join(area, Location.parent_id == area.id)
        .outerjoin(people, (people.location_id == Location.id) & (people.field == "population"))
        .where(
            Location.microplan_id == microplan_id,
            Location.level == LocationLevel.SETTLEMENT,
            ~registered.exists(),
        )
        .order_by(area.name, Location.name, Location.id)
    )
    return [WithoutPastData(*row) for row in session.execute(stmt)]
