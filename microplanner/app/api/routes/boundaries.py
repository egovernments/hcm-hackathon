"""The matching screen: which HCM boundary each place of the files is (Ch 6)."""

from __future__ import annotations

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Path, Query
from sqlalchemy.orm import Session

from app.adapters.db.models import Microplan
from app.adapters.db.session import transaction
from app.api.deps import (
    Boundaries,
    BoundaryToolsDep,
    CurrentUser,
    Db,
    TenantPlan,
    TenantPlanId,
    tenant_plan_id,
)
from app.api.schemas import (
    CODE_MAX,
    CODE_PATTERN,
    NAME_MAX,
    AreaFound,
    BoundaryFound,
    MatchPlaces,
    PlacesOut,
    ResolvePlace,
)
from app.services.boundary_matching.commands import match_places, resolve_place, search_places
from app.services.boundary_matching.queries import places_view
from app.services.microplans.commands import get_microplan

router = APIRouter(prefix="/microplans/{microplan_id}/boundaries", tags=["boundaries"])
areas = APIRouter(prefix="/boundaries", tags=["boundaries"])
MatchId = Annotated[str, Path(max_length=CODE_MAX, pattern=CODE_PATTERN)]
PAGE = 100


@areas.get("/search", response_model=list[AreaFound])
def search_areas(
    boundaries: Boundaries,
    q: Annotated[str, Query(min_length=2, max_length=NAME_MAX)],
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
) -> list[AreaFound]:
    """The area a new plan is about, by name or code, before there is a plan. The best result first.

    Accents and capitals don't matter. Villages are not in it: a plan is about an area with villages.
    """
    return [
        AreaFound(
            code=f.node.code,
            name=f.node.name,
            boundary_type=f.node.level,
            path=f.path,
            has_places=not f.node.is_leaf,
        )
        for f in boundaries.find(q, limit=limit)
    ]


def _screen(db: Session, plan: Microplan) -> PlacesOut:
    return PlacesOut.from_view(places_view(db, plan, limit=PAGE))


@router.get("", response_model=PlacesOut)
def places(
    plan: TenantPlan,
    db: Db,
    *,
    to_decide: bool = False,
    offset: Annotated[int, Query(ge=0, le=2**31 - 1)] = 0,
    limit: Annotated[int, Query(ge=1, le=500)] = PAGE,
) -> PlacesOut:
    """Open places first. ``to_decide=true`` leaves out the ones that are done."""
    return PlacesOut.from_view(places_view(db, plan, to_decide_only=to_decide, offset=offset, limit=limit))


@router.post("", response_model=PlacesOut)
def match(
    plan_id: TenantPlanId, tools: BoundaryToolsDep, user: CurrentUser, body: MatchPlaces | None = None
) -> PlacesOut:
    """Match every place of the confirmed sheets with HCM. What a user decided stays.

    409 while a sheet still waits to be confirmed. Send a ``level_map`` if the tool picked the wrong HCM
    boundary types. The answer is the first page of the screen.
    """
    match_places(tools, plan_id, user, level_map=body.wanted() if body else None)
    with transaction(tools.sessions) as db:
        return _screen(db, get_microplan(db, plan_id))


@router.get("/types", response_model=list[str], dependencies=[Depends(tenant_plan_id)])
def types(tools: BoundaryToolsDep) -> list[str]:
    """HCM's boundary types from the top down, to choose a ``level_map`` from."""
    return tools.boundaries.levels()


@router.get("/search", response_model=list[BoundaryFound])
def search(
    plan_id: TenantPlanId,
    tools: BoundaryToolsDep,
    level: Literal["health_area", "settlement"],
    q: Annotated[str, Query(min_length=1, max_length=NAME_MAX)],
) -> list[BoundaryFound]:
    """HCM places of the plan's area by name or code, 20 at most."""
    return [
        BoundaryFound(code=f.node.code, name=f.node.name, boundary_type=f.node.level, under=f.under)
        for f in search_places(tools, plan_id, level, q)
    ]


@router.patch("/{match_id}", response_model=PlacesOut)
def resolve(
    *,
    plan_id: TenantPlanId,
    match_id: MatchId,
    body: ResolvePlace,
    tools: BoundaryToolsDep,
    user: CurrentUser,
) -> PlacesOut:
    """Pick the boundary of a place, or say with ``null`` that HCM does not have it."""
    resolve_place(tools, plan_id, match_id, body.boundary_code, user, note=body.note)
    with transaction(tools.sessions) as db:
        return _screen(db, get_microplan(db, plan_id))
