"""Check the plan against buildings, and see them on the map (Ch 10.9)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Query

from app.api.deps import CurrentUser, Db, Roofs, TenantPlan
from app.api.schemas import CODE_MAX, CODE_PATTERN, BuildingsOut, CampsOut, MapPointsOut, OutlineOut
from app.services.buildings.queries import buildings_view, camps_view, map_points, outlines
from app.services.buildings.switch import switch_off, switch_on

router = APIRouter(prefix="/microplans/{microplan_id}", tags=["buildings"])


@router.post("/buildings", response_model=BuildingsOut)
def check(plan: TenantPlan, db: Db, roofs: Roofs, user: CurrentUser) -> BuildingsOut:
    """Check this plan against buildings. During the review at once, otherwise with the next build.

    Call it again to read the buildings around villages that were placed since then.
    409 if this server has no file with buildings.
    """
    switch_on(db, plan.id, user, roofs)
    return BuildingsOut.model_validate(buildings_view(db, plan))


@router.delete("/buildings", response_model=BuildingsOut)
def stop(plan: TenantPlan, db: Db, user: CurrentUser) -> BuildingsOut:
    """Stop checking. What was accepted from the suggestions stays."""
    switch_off(db, plan.id, user)
    return BuildingsOut.model_validate(buildings_view(db, plan))


@router.get("/buildings", response_model=BuildingsOut)
def summary(plan: TenantPlan, db: Db) -> BuildingsOut:
    """How many buildings have each colour. Every building is counted once."""
    return BuildingsOut.model_validate(buildings_view(db, plan))


@router.get("/camps", response_model=CampsOut)
def camps(plan: TenantPlan, db: Db, extra: Annotated[int, Query(ge=0, le=20)] = 5) -> CampsOut:
    """The best places for 0, 1, ... ``extra`` more camps, and how many people each step brings in reach.

    Changes nothing. The camps worth it are also issues, where they can be accepted.
    """
    return CampsOut.model_validate(camps_view(db, plan, extra))


@router.get("/buildings/points", response_model=MapPointsOut)
def points(
    plan: TenantPlan,
    db: Db,
    *,
    around: Annotated[str | None, Query(max_length=CODE_MAX, pattern=CODE_PATTERN)] = None,
    km: Annotated[float, Query(gt=0, le=50)] = 3,
    offset: Annotated[int, Query(ge=0, le=2**31 - 1)] = 0,
    limit: Annotated[int, Query(ge=1, le=50_000)] = 20_000,
) -> MapPointsOut:
    """The buildings themselves; ``around`` one place, only those within ``km`` north, south, east and west.

    The colour never depends on what you look at: a building of the next village is not a gap.
    """
    return MapPointsOut.model_validate(map_points(db, plan, around=around, km=km, offset=offset, limit=limit))


@router.get("/boundary-shapes", response_model=list[OutlineOut])
def shapes(plan: TenantPlan, db: Db) -> list[OutlineOut]:
    """The outlines that were loaded, a little simplified, to draw them on a map."""
    return [OutlineOut.model_validate(o) for o in outlines(db, plan)]
