"""What the comparison screen shows (docs/database.md, Ch 10.11)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.adapters.db.models import Location, ReferenceDataset, ReferenceSource, ReferenceValue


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
    return [ComparisonRow(*row) for row in session.execute(stmt)]
