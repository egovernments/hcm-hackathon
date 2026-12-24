"""The plan screens: build it, look at it, change a number, a rate or a place (Ch 7 to 9)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Annotated

from fastapi import APIRouter, Path, Query, status
from sqlalchemy.orm import Session

from app.adapters.db.models import LocationLevel, Microplan
from app.adapters.geo import PopulationGrid, RoofSource
from app.adapters.hcm.boundary import BoundarySource
from app.adapters.hcm.tables import HcmData
from app.api.deps import Boundaries, CurrentUser, Db, Grid, Hcm, Roofs, TenantPlan
from app.api.schemas import (
    CODE_MAX,
    CODE_PATTERN,
    NOTE_MAX,
    AddSettlement,
    AddSite,
    ApplyRates,
    ApplyScenario,
    ChangePreviewOut,
    ChangeValue,
    EarlierPlaceOut,
    LocationDetailOut,
    LocationOut,
    MoveSettlement,
    PlanOut,
    PreviewMove,
    PreviewValue,
    RateOut,
    SaveScenario,
    ScenarioOut,
    SetPosition,
    SetRate,
    TotalChangeOut,
    TryOut,
    TryRates,
    VehicleOptionOut,
)
from app.core.config import get_settings
from app.domain.actor import Actor
from app.services.outside_data.commands import collect
from app.services.outside_data.from_hcm import refresh_from_hcm
from app.services.planning.build import build_plan
from app.services.planning.commands import choose_value, reopen_plan, set_assumption, set_override
from app.services.planning.last_places import EarlierPlace, earlier_places, suggest_last_places
from app.services.planning.places import (
    NewSettlement,
    NewSite,
    Placement,
    Position,
    add_settlement,
    add_site,
    hcm_area,
    move_settlement,
    remove_place,
    set_positions,
)
from app.services.planning.queries import list_places, list_rates, place_detail, plan_view
from app.services.planning.scenarios import apply_scenario, delete_scenario, list_scenarios, save_scenario
from app.services.planning.story import preview_change
from app.services.planning.try_out import apply_changes, try_rates
from app.services.planning.vehicles import site_vehicles

router = APIRouter(prefix="/microplans/{microplan_id}", tags=["plan"])
LocationId = Annotated[str, Path(max_length=CODE_MAX, pattern=CODE_PATTERN)]
ScenarioId = Annotated[str, Path(max_length=CODE_MAX, pattern=CODE_PATTERN)]
LocationFilter = Annotated[str | None, Query(max_length=CODE_MAX, pattern=CODE_PATTERN)]
Name = Annotated[str, Path(max_length=CODE_MAX, pattern=CODE_PATTERN)]


@router.get("/plan", response_model=PlanOut)
def plan_summary(plan: TenantPlan, db: Db) -> PlanOut:
    """Totals of the plan and of each health area. ``is_current: false``: build it (again) first."""
    return PlanOut.model_validate(plan_view(db, plan))


@router.post("/plan", response_model=PlanOut)
def build(
    *,
    plan: TenantPlan,
    db: Db,
    user: CurrentUser,
    boundaries: Boundaries,
    hcm: Hcm,
    grid: Grid,
    roofs: Roofs,
) -> PlanOut:
    """Build the plan from the confirmed files. What the user set in an earlier build stays.

    The households of the last campaign and the outlines of the places come from HCM by themselves, unless a
    user loaded their own (see ``/reference-datasets``).

    409 until every sheet is confirmed and every place decided, and during the review (reopen first).
    """
    return build_with_outside_data(plan, db, user, OutsideSources(boundaries, hcm, grid, roofs))


@dataclass(frozen=True)
class OutsideSources:
    """What this server can compare a plan with."""

    boundaries: BoundarySource
    hcm: HcmData | None
    grid: PopulationGrid | None
    roofs: RoofSource | None


def build_with_outside_data(plan: Microplan, db: Session, user: Actor, sources: OutsideSources) -> PlanOut:
    """The same build for a plan from files and a plan from answers of the field."""
    boundaries, hcm = sources.boundaries, sources.hcm
    if hcm is not None:
        refresh_from_hcm(db, get_settings(), plan.id, boundaries, hcm)
    outside = collect(db, plan.id, boundaries, sources.grid, sources.roofs)
    build_plan(db, plan.id, user, outside=outside)
    if hcm is not None:
        suggest_last_places(db, plan.id, _earlier_places(plan, db, boundaries, hcm))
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


@router.post("/plan/settlements", response_model=LocationDetailOut, status_code=status.HTTP_201_CREATED)
def new_settlement(
    plan: TenantPlan, body: AddSettlement, db: Db, user: CurrentUser, boundaries: Boundaries
) -> LocationDetailOut:
    """A village the files missed. It is planned like the others and stays when the plan is built again."""
    hcm = hcm_area(db, plan.id, boundaries) if body.boundary_code else None
    new = NewSettlement(**body.model_dump(exclude={"reason"}))
    village = add_settlement(db, plan.id, user, new, reason=body.reason, hcm=hcm)
    return LocationDetailOut.from_detail(place_detail(db, plan.id, village.id))


@router.post("/plan/sites", response_model=LocationDetailOut, status_code=status.HTTP_201_CREATED)
def new_site(plan: TenantPlan, body: AddSite, db: Db, user: CurrentUser) -> LocationDetailOut:
    """A site gets numbers as soon as it serves a village."""
    new = NewSite(**body.model_dump(exclude={"reason"}))
    site = add_site(db, plan.id, user, new, reason=body.reason)
    return LocationDetailOut.from_detail(place_detail(db, plan.id, site.id))


@router.patch("/plan/locations/{location_id}", response_model=LocationDetailOut)
def move(
    plan: TenantPlan, location_id: LocationId, body: MoveSettlement, db: Db, user: CurrentUser
) -> LocationDetailOut:
    """Another site delivers to this village. Both sites are calculated again."""
    _move(db, plan, user, location_id, body)
    return LocationDetailOut.from_detail(place_detail(db, plan.id, location_id))


@router.post("/plan/locations/{location_id}/preview", response_model=ChangePreviewOut)
def preview_move(
    plan: TenantPlan, location_id: LocationId, body: PreviewMove, db: Db, user: CurrentUser
) -> ChangePreviewOut:
    """What moving this village would do to the totals (cost too). Changes nothing; refused like the move."""
    totals, _ = preview_change(db, plan, lambda: _move(db, plan, user, location_id, body))
    return ChangePreviewOut(totals=[TotalChangeOut.model_validate(t) for t in totals])


def _move(db: Session, plan: Microplan, user: Actor, location_id: str, body: MoveSettlement) -> None:
    move_settlement(
        db, plan.id, user, location_id=location_id, served_by_id=body.served_by_id, reason=body.reason
    )


@router.get("/plan/locations/{location_id}/vehicles", response_model=list[VehicleOptionOut])
def vehicles(plan: TenantPlan, location_id: LocationId, db: Db) -> list[VehicleOptionOut]:
    """Every vehicle for this site: trips, transport cost, and whether it can use the site's access.

    Allowed ones first, then the cheapest.
    """
    return [VehicleOptionOut.model_validate(o) for o in site_vehicles(db, plan, location_id)]


@router.patch("/plan/locations/{location_id}/position", response_model=LocationDetailOut)
def position(
    plan: TenantPlan, location_id: LocationId, body: SetPosition, db: Db, user: CurrentUser
) -> LocationDetailOut:
    """Where a site or a village is. It stays when the plan is built again, whatever the files say."""
    where = Position(**body.model_dump(exclude={"reason"}))
    set_positions(db, plan.id, user, [Placement(location_id, where, body.reason)])
    return LocationDetailOut.from_detail(place_detail(db, plan.id, location_id))


def _earlier_places(
    plan: Microplan, db: Session, boundaries: BoundarySource, hcm: HcmData
) -> list[EarlierPlace]:
    area = hcm_area(db, plan.id, boundaries)
    return earlier_places(area, hcm.facilities(area.codes))


@router.get("/plan/earlier-places", response_model=list[EarlierPlaceOut])
def list_earlier_places(plan: TenantPlan, db: Db, boundaries: Boundaries, hcm: Hcm) -> list[EarlierPlaceOut]:
    """The facilities HCM has in the area of the plan, to choose the place of a site from.

    Sites that clearly are one of them are suggested as issues (``last_site_place``) by the build.
    """
    if hcm is None:
        return []
    return [EarlierPlaceOut.from_place(p) for p in _earlier_places(plan, db, boundaries, hcm)]


@router.delete("/plan/locations/{location_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove(
    plan: TenantPlan,
    location_id: LocationId,
    reason: Annotated[str, Query(min_length=1, max_length=NOTE_MAX)],
    db: Db,
    user: CurrentUser,
) -> None:
    """Only places a user added. 409 for a place of the files, and for a site that serves villages."""
    remove_place(db, plan.id, user, location_id=location_id, reason=reason)


@router.patch("/plan/locations/{location_id}/values/{field}", response_model=LocationDetailOut)
def change_number(
    *, plan: TenantPlan, location_id: LocationId, field: Name, body: ChangeValue, db: Db, user: CurrentUser
) -> LocationDetailOut:
    """Set your own number (``value``), or say which version counts (``choose``). Needs a reason."""
    _change_number(db, plan, user, location_id, field, body)
    return LocationDetailOut.from_detail(place_detail(db, plan.id, location_id))


@router.post("/plan/locations/{location_id}/values/{field}/preview", response_model=ChangePreviewOut)
def preview_number(
    *, plan: TenantPlan, location_id: LocationId, field: Name, body: PreviewValue, db: Db, user: CurrentUser
) -> ChangePreviewOut:
    """What this change of a number would do to the totals (cost too). Changes nothing; refused like it."""
    totals, _ = preview_change(db, plan, lambda: _change_number(db, plan, user, location_id, field, body))
    return ChangePreviewOut(totals=[TotalChangeOut.model_validate(t) for t in totals])


def _change_number(  # noqa: PLR0917  the route's own arguments, passed on
    db: Session, plan: Microplan, user: Actor, location_id: str, field: str, body: ChangeValue
) -> None:
    if body.choose is not None:
        choose_value(
            db, plan.id, user, location_id=location_id, field=field, slot=body.choose, reason=body.reason
        )
    else:
        set_override(
            db, plan.id, user, location_id=location_id, field=field, value=body.value, reason=body.reason
        )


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


@router.post("/try", response_model=TryOut)
def try_out(plan: TenantPlan, body: TryRates, db: Db) -> TryOut:
    """The plan with other rates, calculated in memory: totals, health areas and sites that change.

    Stores nothing, logs nothing. Only while the plan is reviewed (409 otherwise).
    """
    return TryOut.model_validate(try_rates(db, plan, body.as_changes()))


@router.get("/scenarios", response_model=list[ScenarioOut])
def scenarios(plan: TenantPlan, db: Db) -> list[ScenarioOut]:
    """The kept scenarios of the plan, oldest first. Only their figures: try them to see what they give."""
    return [ScenarioOut.model_validate(s) for s in list_scenarios(db, plan.id)]


@router.post("/scenarios", response_model=ScenarioOut, status_code=status.HTTP_201_CREATED)
def keep_scenario(plan: TenantPlan, body: SaveScenario, db: Db, user: CurrentUser) -> ScenarioOut:
    """Keep figures under a name, while the plan is reviewed. The same name again replaces its figures."""
    row = save_scenario(db, plan.id, user, name=body.name, changes=body.as_changes())
    db.refresh(row)  # timestamps of the server
    return ScenarioOut.model_validate(row)


@router.delete("/scenarios/{scenario_id}", status_code=status.HTTP_204_NO_CONTENT)
def drop_scenario(plan: TenantPlan, scenario_id: ScenarioId, db: Db, user: CurrentUser) -> None:
    delete_scenario(db, plan.id, user, scenario_id)


@router.post("/scenarios/{scenario_id}/apply", response_model=list[TotalChangeOut])
def go_ahead_with(
    plan: TenantPlan, scenario_id: ScenarioId, body: ApplyScenario, db: Db, user: CurrentUser
) -> list[TotalChangeOut]:
    """Its figures become the plan's, logged with the reason; the totals before and after."""
    totals = apply_scenario(db, plan, user, scenario_id, reason=body.reason)
    return [TotalChangeOut.model_validate(t) for t in totals]


@router.post("/rates/apply", response_model=list[TotalChangeOut])
def apply(plan: TenantPlan, body: ApplyRates, db: Db, user: CurrentUser) -> list[TotalChangeOut]:
    """Store what was tried out: every rate is changed and logged with the reason, then one recalculation.

    Returns the totals before and after, the same as ``/try`` showed.
    """
    totals = apply_changes(db, plan, user, body.as_changes(), reason=body.reason)
    return [TotalChangeOut.model_validate(t) for t in totals]
