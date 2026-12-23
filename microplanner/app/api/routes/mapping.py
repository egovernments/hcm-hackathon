"""The mapping screen: what every column and category value means (Ch 4 and 5).

Every request answers with the whole screen, because one change can touch other sheets.
"""

from __future__ import annotations

from fastapi import APIRouter
from sqlalchemy.orm import Session

from app.adapters.db.models import Microplan
from app.adapters.db.session import transaction
from app.api.deps import CurrentUser, Db, SheetId, TenantPlan, TenantPlanId, Tools
from app.api.schemas import MappingOut, MapSheet
from app.core.config import get_settings
from app.services.mapping.propose import MappingTools, propose_plan, propose_sheet
from app.services.mapping.queries import mapping_view
from app.services.microplans.commands import get_microplan

router = APIRouter(prefix="/microplans/{microplan_id}", tags=["mapping"])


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
