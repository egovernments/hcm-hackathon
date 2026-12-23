"""The last screen: check the plan, make it final, open it again (Ch 13)."""

from __future__ import annotations

from fastapi import APIRouter

from app.api.deps import CurrentUser, Db, TenantPlan
from app.api.schemas import CheckOut, FinaliseOut, MicroplanOut, ReopenReview
from app.services.microplans.commands import get_microplan
from app.services.microplans.finalise import finalise_plan, last_checks, reopen_review

router = APIRouter(prefix="/microplans/{microplan_id}", tags=["final"])


@router.post("/finalise", response_model=FinaliseOut)
def finalise(plan: TenantPlan, db: Db, user: CurrentUser) -> FinaliseOut:
    """Run the final checks. If every hard one passes, the plan is final from now on.

    A check that fails is an answer, not an error: 200, with ``status: issue_review`` and what is wrong.
    """
    finalise_plan(db, plan.id, user)
    status = get_microplan(db, plan.id).status
    return FinaliseOut(status=status, checks=checks(plan, db))


@router.get("/checks", response_model=list[CheckOut])
def checks(plan: TenantPlan, db: Db) -> list[CheckOut]:
    """The newest run. Empty if nobody tried to finalise the plan yet."""
    return [CheckOut.model_validate(c) for c in last_checks(db, plan.id)]


@router.post("/reopen-review", response_model=MicroplanOut)
def reopen(plan: TenantPlan, body: ReopenReview, db: Db, user: CurrentUser) -> MicroplanOut:
    """Change a final plan."""
    reopen_review(db, plan.id, user, reason=body.reason)
    db.refresh(plan)
    return MicroplanOut.model_validate(plan)
