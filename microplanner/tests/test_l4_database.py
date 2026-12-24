"""L4 tables: the database itself refuses rows that contradict each other (docs/database.md, Ch 7 to 9)."""

from __future__ import annotations

from typing import Any

import pytest
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.adapters.db.models import (
    CampaignTemplate,
    Location,
    LocationLevel,
    LocationValue,
    PlanAssumption,
    PointSource,
    RateSource,
    Slot,
)
from app.adapters.hcm.boundary import StaticBoundarySource
from tests.api import create_plan


@pytest.fixture
def plan(db: Session, llin_template: CampaignTemplate, boundaries: StaticBoundarySource) -> str:
    plan_id = create_plan(db, boundaries, "kb")
    db.add(Location(id="area", microplan_id=plan_id, level=LocationLevel.HEALTH_AREA, name="A"))
    db.flush()
    db.add(Location(id="site", microplan_id=plan_id, level=LocationLevel.SITE, name="S", parent_id="area"))
    db.flush()
    return plan_id


VILLAGE = {"level": LocationLevel.SETTLEMENT, "name": "V", "parent_id": "area", "served_by_id": "site"}


@pytest.mark.parametrize(
    ("change", "constraint"),
    [
        ({"served_by_id": None}, "settlement_has_site"),
        ({"level": LocationLevel.SITE}, "settlement_has_site"),
        ({"located_in_id": "area"}, "only_sites_are_in_villages"),
        ({"parent_id": "v2"}, "not_its_own_parent"),
        ({"point": "SRID=4326;POINT(15 10)"}, "point_has_source"),
        ({"point_source": PointSource.FILE}, "point_has_source"),
        ({"parent_id": "nowhere"}, "fk_location_parent_id"),
    ],
)
def test_locations(db: Session, plan: str, change: dict[str, Any], constraint: str) -> None:
    db.add(Location(id="v1", microplan_id=plan, **VILLAGE))
    db.flush()  # the same row without the change is fine
    db.add(Location(id="v2", microplan_id=plan, **VILLAGE | change))
    with pytest.raises(IntegrityError, match=constraint):
        db.flush()


NUMBER = {"location_id": "site", "computed_value": 24, "chosen": Slot.COMPUTED}


@pytest.mark.parametrize(
    ("change", "constraint"),
    [
        ({"computed_value": None}, 'null value in column "final_value"'),
        ({"chosen": Slot.USER, "updated_by": "u1"}, 'null value in column "final_value"'),
        ({"file_value": 20}, "file_value_has_row"),
        ({"source_column": "D"}, "row_and_column"),
        ({"user_value": 5, "chosen": Slot.USER}, "user_is_known"),
        ({"field": "bales"}, "uq_location_value_location_id"),
    ],
)
def test_values(db: Session, plan: str, change: dict[str, Any], constraint: str) -> None:
    db.add(LocationValue(id="1", microplan_id=plan, field="bales", **NUMBER))
    db.flush()
    db.add(LocationValue(**{"id": "2", "microplan_id": plan, "field": "nets", **NUMBER, **change}))
    with pytest.raises(IntegrityError, match=constraint):
        db.flush()


def test_the_database_fills_in_the_final_value(db: Session, plan: str) -> None:
    row = LocationValue(id="1", microplan_id=plan, field="bales", user_value=30, updated_by="u1", **NUMBER)
    db.add(row)
    db.flush()
    db.refresh(row)
    assert row.final_value == 24
    row.chosen = Slot.USER
    db.flush()
    db.refresh(row)
    assert row.final_value == 30


RATE = {"key": "k", "category": "c", "value": 5, "default_value": 5, "source": RateSource.TEMPLATE}


@pytest.mark.parametrize(
    ("change", "constraint"),
    [
        ({"key": "k"}, "uq_plan_assumption_one_per_place"),  # also when both are for the whole plan
        ({"value": 0}, "positive"),
        ({"default_value": -1}, "positive"),
        ({"changed_by": "u1"}, "changed_by_and_at"),
    ],
)
def test_rates(db: Session, plan: str, change: dict[str, Any], constraint: str) -> None:
    db.add(PlanAssumption(microplan_id=plan, **RATE))
    db.add(PlanAssumption(microplan_id=plan, location_id="area", **RATE))
    db.flush()
    db.add(PlanAssumption(microplan_id=plan, **RATE | {"key": "other"} | change))
    with pytest.raises(IntegrityError, match=constraint):
        db.flush()
