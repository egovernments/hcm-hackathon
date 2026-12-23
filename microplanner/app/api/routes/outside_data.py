"""Outside data: load last campaign's households, see every source next to the plan (Ch 10)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Form, Query, UploadFile, status

from app.adapters.db.models import ReferenceSource
from app.api.deps import Boundaries, CurrentUser, Db, Grid, Roofs, TenantPlan
from app.api.schemas import NAME_MAX, ComparisonOut, DashboardOut, DatasetOut, WithoutPastDataOut
from app.core.config import get_settings
from app.services.buildings.shapes import load_shapes, remove_shapes
from app.services.outside_data.commands import (
    NEWEST_YEAR,
    OLDEST_YEAR,
    load_golden_set,
    remove_golden_set,
)
from app.services.outside_data.dashboard import dashboard_view
from app.services.outside_data.queries import list_comparisons, list_datasets, list_without_past_data

router = APIRouter(prefix="/microplans/{microplan_id}", tags=["outside data"])


@router.post("/reference-datasets/golden-set", response_model=DatasetOut, status_code=status.HTTP_201_CREATED)
def load(
    *,
    plan: TenantPlan,
    file: UploadFile,
    label: Annotated[str, Form(min_length=1, max_length=NAME_MAX)],
    data_year: Annotated[int, Form(ge=OLDEST_YEAR, le=NEWEST_YEAR)],
    db: Db,
    boundaries: Boundaries,
    grid: Grid,
    roofs: Roofs,
    user: CurrentUser,
) -> DatasetOut:
    """The households the last campaign registered, as a CSV file with the columns ``boundary_code``,
    ``latitude``, ``longitude`` and ``people``. Replaces what was loaded before.

    Other columns are not read, positions are rounded to about 100 m, and the file is not kept.
    """
    dataset = load_golden_set(
        db,
        get_settings(),
        plan.id,
        user,
        file_name=file.filename or "",
        data=file.file.read(),
        label=label,
        data_year=data_year,
        boundaries=boundaries,
        grid=grid,
        roofs=roofs,
    )
    return DatasetOut.model_validate(dataset)


@router.delete("/reference-datasets/golden-set", status_code=status.HTTP_204_NO_CONTENT)
def remove(plan: TenantPlan, db: Db, grid: Grid, roofs: Roofs, user: CurrentUser) -> None:
    """Take the households out again. Numbers and villages that were accepted from them stay."""
    remove_golden_set(db, plan.id, user, grid=grid, roofs=roofs)


@router.post(
    "/reference-datasets/boundary-shapes", response_model=DatasetOut, status_code=status.HTTP_201_CREATED
)
def load_outlines(
    *,
    plan: TenantPlan,
    file: UploadFile,
    label: Annotated[str, Form(min_length=1, max_length=NAME_MAX)],
    data_year: Annotated[int, Form(ge=OLDEST_YEAR, le=NEWEST_YEAR)],
    licence: Annotated[str | None, Form(max_length=NAME_MAX)] = None,
    db: Db,
    boundaries: Boundaries,
    roofs: Roofs,
    user: CurrentUser,
) -> DatasetOut:
    """The outlines of villages, health areas or the district, as GeoJSON in latitude and longitude. Each
    feature has its HCM code as the property ``boundary_code``. Replaces what was loaded before.

    Outlines of neighbouring places are welcome: their buildings are then not taken for a gap of this plan.
    """
    dataset = load_shapes(
        db,
        get_settings(),
        plan.id,
        user,
        file_name=file.filename or "",
        data=file.file.read(),
        label=label,
        data_year=data_year,
        licence=licence,
        boundaries=boundaries,
        roofs=roofs,
    )
    return DatasetOut.model_validate(dataset)


@router.delete("/reference-datasets/boundary-shapes", status_code=status.HTTP_204_NO_CONTENT)
def remove_outlines(plan: TenantPlan, db: Db, roofs: Roofs, user: CurrentUser) -> None:
    remove_shapes(db, plan.id, user, roofs=roofs)


@router.get("/reference-datasets", response_model=list[DatasetOut])
def datasets(plan: TenantPlan, db: Db) -> list[DatasetOut]:
    """WorldPop appears by itself, with the first build in which villages have a position."""
    return [DatasetOut.model_validate(d) for d in list_datasets(db, plan.id)]


@router.get("/comparison", response_model=list[ComparisonOut])
def comparison(
    plan: TenantPlan,
    db: Db,
    *,
    source: ReferenceSource | None = None,
    offset: Annotated[int, Query(ge=0, le=2**31 - 1)] = 0,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
) -> list[ComparisonOut]:
    """Every outside number next to ours: places the plan does not have, then the largest differences."""
    rows = list_comparisons(db, plan.id, source=source, offset=offset, limit=limit)
    return [ComparisonOut.model_validate(r) for r in rows]


@router.get("/comparison/without-past-data", response_model=list[WithoutPastDataOut])
def without_past_data(plan: TenantPlan, db: Db) -> list[WithoutPastDataOut]:
    """Villages the last campaign says nothing about: show "no past data", not "no difference"."""
    return [WithoutPastDataOut.model_validate(v) for v in list_without_past_data(db, plan.id)]


@router.get("/dashboard", response_model=DashboardOut)
def dashboard(plan: TenantPlan, db: Db) -> DashboardOut:
    """The districts overview: per health area, the plan next to every source, and what needs a look first.

    Reads only. A source that was not loaded is empty, never zero.
    """
    return DashboardOut.model_validate(dashboard_view(db, plan))
