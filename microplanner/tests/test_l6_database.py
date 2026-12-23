"""L6 tables: the database itself refuses rows that contradict each other (docs/database.md, Ch 10)."""

from __future__ import annotations

from typing import Any

import pytest
from sqlalchemy import delete, func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.adapters.db.models import (
    CampaignTemplate,
    Location,
    LocationLevel,
    ReferenceDataset,
    ReferencePoint,
    ReferenceSource,
    ReferenceValue,
)
from app.adapters.hcm.boundary import StaticBoundarySource
from tests.api import create_plan


def dataset(plan: str, **change: Any) -> ReferenceDataset:
    values = {
        "id": "ds", "source": ReferenceSource.GOLDEN_SET, "label": "LLIN 2025", "data_year": 2025,
        "record_count": 1, "sha256": "0", "loaded_by": "u1",
    }  # fmt: skip
    return ReferenceDataset(microplan_id=plan, **values | change)


def value(plan: str, **change: Any) -> ReferenceValue:
    values = {
        "reference_dataset_id": "ds", "boundary_code": "V1", "boundary_name": "V1", "field": "population",
        "value": 5, "method": "sum",
    }  # fmt: skip
    return ReferenceValue(microplan_id=plan, **values | change)


@pytest.fixture
def plan(db: Session, llin_template: CampaignTemplate, boundaries: StaticBoundarySource) -> str:
    plan_id = create_plan(db, boundaries, "kb")
    db.add(Location(id="area", microplan_id=plan_id, level=LocationLevel.HEALTH_AREA, name="A"))
    db.add(dataset(plan_id))
    db.flush()
    return plan_id


def test_one_dataset_per_source(db: Session, plan: str) -> None:
    db.add(dataset(plan, id="ds2", source=ReferenceSource.WORLDPOP))
    db.flush()
    db.add(dataset(plan, id="ds3"))
    with pytest.raises(IntegrityError, match="uq_reference_dataset_microplan_id_source"):
        db.flush()


def test_only_known_sources(db: Session, plan: str) -> None:
    with pytest.raises(IntegrityError, match="ck_reference_dataset_source"):
        db.execute(text("UPDATE reference_dataset SET source = 'a_friend'"))


def test_a_household_has_people(db: Session, plan: str) -> None:
    db.add(ReferencePoint(reference_dataset_id="ds", boundary_code="V1", people=0))
    with pytest.raises(IntegrityError, match="has_people"):
        db.flush()


def test_one_value_per_place_and_source(db: Session, plan: str) -> None:
    db.add_all([value(plan), value(plan, boundary_code="V2")])
    db.flush()
    db.add(value(plan))
    with pytest.raises(IntegrityError, match="uq_reference_value"):
        db.flush()


def test_what_goes_with_what(db: Session, plan: str) -> None:
    """A place that is removed leaves the number; a dataset takes its households and numbers with it."""
    db.add_all([value(plan, id="rv", location_id="area"), value(plan, boundary_code="V2")])
    db.add(ReferencePoint(reference_dataset_id="ds", boundary_code="V1", people=5))
    db.flush()
    db.execute(delete(Location).where(Location.id == "area"))
    assert db.scalar(select(ReferenceValue.location_id).where(ReferenceValue.id == "rv")) is None
    db.execute(delete(ReferenceDataset))
    counts = [db.scalar(select(func.count()).select_from(t)) for t in (ReferenceValue, ReferencePoint)]
    assert counts == [0, 0]
