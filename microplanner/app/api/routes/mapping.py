"""The mapping screen: what every column and category value means (Ch 4 and 5).

Every change answers with the whole screen, because one change can touch other sheets.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Path
from sqlalchemy.orm import Session

from app.adapters.db.models import Microplan
from app.adapters.db.session import transaction
from app.api.deps import CurrentUser, Db, SheetId, TenantPlan, TenantPlanId, Tools
from app.api.schemas import (
    CODE_MAX,
    CODE_PATTERN,
    IgnoreSheet,
    MappingOut,
    MapSheet,
    SetColumn,
    SetValue,
)
from app.core.config import get_settings
from app.services.mapping.commands import confirm_sheet, ignore_sheet, set_column, set_value
from app.services.mapping.propose import MappingTools, propose_plan, propose_sheet, propose_values
from app.services.mapping.queries import mapping_view
from app.services.microplans.commands import get_microplan

router = APIRouter(prefix="/microplans/{microplan_id}", tags=["mapping"])
ColumnLetter = Annotated[str, Path(pattern=r"^[A-Z]{1,3}$", examples=["C"])]
ValueId = Annotated[str, Path(max_length=CODE_MAX, pattern=CODE_PATTERN)]


def _screen(db: Session, plan: Microplan) -> MappingOut:
    return MappingOut.from_view(mapping_view(db, plan, auto_accept=get_settings().column_auto_accept))


def _screen_after(tools: MappingTools, plan_id: str) -> MappingOut:
    with transaction(tools.sessions) as db:
        return _screen(db, get_microplan(db, plan_id))


@router.get("/mapping", response_model=MappingOut)
def get_mapping(plan: TenantPlan, db: Db) -> MappingOut:
    return _screen(db, plan)


@router.post("/mapping", response_model=MappingOut)
def map_plan(plan_id: TenantPlanId, tools: Tools, user: CurrentUser) -> MappingOut:
    """Propose a mapping for every sheet that has none yet, and which sheets to use.

    Can take a while with the AI on. Without it, the code's own confident matches are proposed.
    """
    propose_plan(tools, plan_id, user)
    return _screen_after(tools, plan_id)


@router.post("/sheets/{sheet_id}/mapping", response_model=MappingOut)
def map_sheet(
    plan_id: TenantPlanId, sheet_id: SheetId, tools: Tools, user: CurrentUser, body: MapSheet | None = None
) -> MappingOut:
    """Map one sheet again from scratch, with your own header row if the tool picked the wrong one.

    Replaces earlier choices for its columns. An ignored sheet is switched back on.
    """
    header_row = body.header_row_number if body else None
    propose_sheet(tools, plan_id, sheet_id, user, header_row_number=header_row)
    return _screen_after(tools, plan_id)


@router.patch("/sheets/{sheet_id}/columns/{column_letter}", response_model=MappingOut)
def change_column(
    *,
    plan_id: TenantPlanId,
    sheet_id: SheetId,
    column_letter: ColumnLetter,
    body: SetColumn,
    tools: Tools,
    user: CurrentUser,
) -> MappingOut:
    """Tick a column by sending its current field, or give it another one."""
    with transaction(tools.sessions) as db:
        set_column(
            db,
            tools.store,
            tools.settings,
            plan_id,
            sheet_id,
            letter=column_letter,
            field=body.field,
            label=body.label,
            actor=user,
        )
    propose_values(tools, plan_id)  # the column may bring category values nobody has seen yet
    return _screen_after(tools, plan_id)


@router.patch("/values/{value_id}", response_model=MappingOut)
def change_value(
    plan: TenantPlan, value_id: ValueId, body: SetValue, db: Db, user: CurrentUser
) -> MappingOut:
    """Tick a value by sending its current code, or choose another one. Counts for the whole plan."""
    set_value(db, plan.id, value_id, body.code, user)
    return _screen(db, plan)


@router.post("/sheets/{sheet_id}/confirm", response_model=MappingOut)
def confirm(plan: TenantPlan, sheet_id: SheetId, db: Db, user: CurrentUser) -> MappingOut:
    """The mapping is right: build the clean rows. 409 with the open points if something is missing."""
    confirm_sheet(db, plan.id, sheet_id, user)
    return _screen(db, plan)


@router.post("/sheets/{sheet_id}/ignore", response_model=MappingOut)
def ignore(
    plan: TenantPlan, sheet_id: SheetId, db: Db, user: CurrentUser, body: IgnoreSheet | None = None
) -> MappingOut:
    """Leave this sheet out of the plan."""
    ignore_sheet(db, plan.id, sheet_id, user, reason=body.reason if body else None)
    return _screen(db, plan)
