"""Outside data: load last campaign's households, see every source next to the plan (Ch 10)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Form, Query, UploadFile, status

from app.adapters.db.models import ReferenceSource
from app.api.deps import Boundaries, CurrentUser, Db, Grid, TenantPlan
from app.api.schemas import NAME_MAX, ComparisonOut, DatasetOut
from app.core.config import get_settings
from app.services.outside_data.commands import (
    NEWEST_YEAR,
    OLDEST_YEAR,
    load_golden_set,
    remove_golden_set,
)
from app.services.outside_data.queries import list_comparisons, list_datasets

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
    )
    return DatasetOut.model_validate(dataset)


@router.delete("/reference-datasets/golden-set", status_code=status.HTTP_204_NO_CONTENT)
def remove(plan: TenantPlan, db: Db, grid: Grid, user: CurrentUser) -> None:
    """Take the households out again. Numbers and villages that were accepted from them stay."""
    remove_golden_set(db, plan.id, user, grid=grid)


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
