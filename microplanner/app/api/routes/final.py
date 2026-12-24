"""The last screen: check the plan, make it final, open it again (Ch 13)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Path, Response

from app.adapters.db.models import OutputFormat
from app.api.deps import CurrentUser, Db, Files, TenantPlan
from app.api.downloads import JSON, XLSX, attachment
from app.api.schemas import (
    CODE_MAX,
    CODE_PATTERN,
    CheckOut,
    FinaliseOut,
    MicroplanOut,
    OutputOut,
    ReopenReview,
    TimingOut,
)
from app.services.export.outputs import list_outputs, read_output
from app.services.history.timing import plan_timing
from app.services.microplans.commands import get_microplan
from app.services.microplans.finalise import finalise_plan, last_checks, reopen_review

router = APIRouter(prefix="/microplans/{microplan_id}", tags=["final"])

OutputId = Annotated[str, Path(max_length=CODE_MAX, pattern=CODE_PATTERN)]
MEDIA_TYPES = {OutputFormat.PACKAGE_JSON: JSON, OutputFormat.XLSX: XLSX}


@router.post("/finalise", response_model=FinaliseOut)
def finalise(plan: TenantPlan, db: Db, files: Files, user: CurrentUser) -> FinaliseOut:
    """Run the final checks. If every hard one passes, the plan is final and its files are made.

    A check that fails is an answer, not an error: 200, with ``status: issue_review`` and what is wrong.
    """
    finalise_plan(db, files, plan.id, user)
    status = get_microplan(db, plan.id).status
    return FinaliseOut(status=status, checks=checks(plan, db), outputs=outputs(plan, db))


@router.get("/checks", response_model=list[CheckOut])
def checks(plan: TenantPlan, db: Db) -> list[CheckOut]:
    """The newest run. Empty if nobody tried to finalise the plan yet."""
    return [CheckOut.model_validate(c) for c in last_checks(db, plan.id)]


@router.get("/timing", response_model=TimingOut)
def timing(plan: TenantPlan, db: Db) -> TimingOut:
    """How long it took from the first file to the final plan."""
    return TimingOut.model_validate(plan_timing(db, plan.id))


@router.get("/outputs", response_model=list[OutputOut])
def outputs(plan: TenantPlan, db: Db) -> list[OutputOut]:
    """The files of every version, the newest first."""
    return [OutputOut.model_validate(o) for o in list_outputs(db, plan.id)]


@router.get("/outputs/{output_id}/file")
def output_file(plan: TenantPlan, output_id: OutputId, db: Db, files: Files) -> Response:
    """Download one file. 409 if its bytes are not the ones that were made then."""
    file = read_output(db, files, plan.id, output_id)
    return attachment(file.name, file.data, MEDIA_TYPES[file.format])


@router.post("/reopen-review", response_model=MicroplanOut)
def reopen(plan: TenantPlan, body: ReopenReview, db: Db, user: CurrentUser) -> MicroplanOut:
    """Change a final plan. The files made from it stay as they are."""
    reopen_review(db, plan.id, user, reason=body.reason)
    db.refresh(plan)
    return MicroplanOut.model_validate(plan)
