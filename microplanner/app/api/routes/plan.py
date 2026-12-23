"""The plan screens: build it, look at it, change a number or a rate (Ch 7 to 9)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Path, Query

from app.adapters.db.models import LocationLevel
from app.api.deps import CurrentUser, Db, TenantPlan
from app.api.schemas import (
    CODE_MAX,
    CODE_PATTERN,
    ChangeValue,
    LocationDetailOut,
    LocationOut,
    PlanOut,
    RateOut,
    SetRate,
)
from app.services.planning.build import build_plan
from app.services.planning.commands import choose_value, reopen_plan, set_assumption, set_override
from app.services.planning.queries import list_places, list_rates, place_detail, plan_view

router = APIRouter(prefix="/microplans/{microplan_id}", tags=["plan"])
LocationId = Annotated[str, Path(max_length=CODE_MAX, pattern=CODE_PATTERN)]
LocationFilter = Annotated[str | None, Query(max_length=CODE_MAX, pattern=CODE_PATTERN)]
Name = Annotated[str, Path(max_length=CODE_MAX, pattern=CODE_PATTERN)]


@router.get("/plan", response_model=PlanOut)
def plan_summary(plan: TenantPlan, db: Db) -> PlanOut:
    """Totals of the plan and of each health area. ``is_current: false``: build it (again) first."""
    return PlanOut.model_validate(plan_view(db, plan))


@router.post("/plan", response_model=PlanOut)
def build(plan: TenantPlan, db: Db, user: CurrentUser) -> PlanOut:
    """Build the plan from the confirmed files. What the user set in an earlier build stays.

    409 until every sheet is confirmed and every place decided, and during the review (reopen first).
    """
    build_plan(db, plan.id, user)
    return PlanOut.model_validate(plan_view(db, plan))


@router.post("/plan/reopen", response_model=PlanOut)
def reopen(plan: TenantPlan, db: Db, user: CurrentUser) -> PlanOut:
    """Back to the mapping. The numbers can be seen but not changed until the plan is built again."""
    reopen_plan(db, plan.id, user)
    return PlanOut.model_validate(plan_view(db, plan))


@router.get("/plan/locations", response_model=list[LocationOut])
def locations(
    plan: TenantPlan,
    db: Db,
    *,
    level: LocationLevel | None = None,
    parent_id: LocationFilter = None,
    served_by_id: LocationFilter = None,
    offset: Annotated[int, Query(ge=0, le=2**31 - 1)] = 0,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
) -> list[LocationOut]:
    """Places from the top down, with the numbers that count."""
    rows = list_places(
        db,
        plan.id,
        level=level,
        parent_id=parent_id,
        served_by_id=served_by_id,
        offset=offset,
        limit=limit,
    )
    return [LocationOut.from_row(r) for r in rows]


@router.get("/plan/locations/{location_id}", response_model=LocationDetailOut)
def location(plan: TenantPlan, location_id: LocationId, db: Db) -> LocationDetailOut:
    """Every version of every number, with the cell or the formula it came from."""
    return LocationDetailOut.from_detail(place_detail(db, plan.id, location_id))


@router.patch("/plan/locations/{location_id}/values/{field}", response_model=LocationDetailOut)
def change_number(
    *, plan: TenantPlan, location_id: LocationId, field: Name, body: ChangeValue, db: Db, user: CurrentUser
) -> LocationDetailOut:
    """Set your own number (``value``), or say which version counts (``choose``). Needs a reason."""
    if body.choose is not None:
        choose_value(
            db, plan.id, user, location_id=location_id, field=field, slot=body.choose, reason=body.reason
        )
    else:
        set_override(
            db, plan.id, user, location_id=location_id, field=field, value=body.value, reason=body.reason
        )
    return LocationDetailOut.from_detail(place_detail(db, plan.id, location_id))


@router.get("/rates", response_model=list[RateOut])
def rates(plan: TenantPlan, db: Db) -> list[RateOut]:
    """The rates of the plan, and those of health areas that have their own."""
    return [RateOut.from_row(r) for r in list_rates(db, plan.id)]


@router.patch("/rates/{key}", response_model=list[RateOut])
def change_rate(plan: TenantPlan, key: Name, body: SetRate, db: Db, user: CurrentUser) -> list[RateOut]:
    """Change a rate for the plan or for one health area (``location_id``); ``null`` takes it back.

    The same value again confirms it. During the review the plan is recalculated at once.
    """
    set_assumption(db, plan.id, user, key=key, value=body.value, location_id=body.location_id, note=body.note)
    return [RateOut.from_row(r) for r in list_rates(db, plan.id)]
