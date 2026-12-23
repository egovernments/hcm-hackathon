"""Put the targets of a final plan into HCM's own campaign file (Ch 13.3)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Form, Response, UploadFile
from pydantic import Json

from app.api.deps import CurrentUser, Db, Files, TenantPlan
from app.api.downloads import XLSX, attachment
from app.api.schemas import HcmExportOut
from app.core.config import get_settings
from app.services.export.hcm_export import CampaignFile, fill_hcm_file, preview_hcm_file

router = APIRouter(prefix="/microplans/{microplan_id}/hcm-export", tags=["hcm export"])


def campaign_file(
    file: UploadFile, columns: Annotated[Json[dict[str, str | None]] | None, Form()] = None
) -> CampaignFile:
    """``file``: HCM's campaign file with the sheet "Boundary List", as downloaded from the admin console.

    ``columns``: only where our suggestion is wrong, as JSON: the hidden key of the column and the measure
    that goes into it, ``{"HCM_ADMIN_CONSOLE_TARGET": "target.households"}``, or null to leave it alone.
    """
    return CampaignFile(file.filename or "", file.file.read(), columns or {})


HcmFile = Annotated[CampaignFile, Depends(campaign_file)]


@router.post("/preview", response_model=HcmExportOut)
def preview(plan: TenantPlan, file: HcmFile, db: Db, files: Files) -> HcmExportOut:
    """What would be written into the file, and what would be left out. Changes and keeps nothing."""
    return HcmExportOut.of(preview_hcm_file(db, files, get_settings(), plan, file))


@router.post("", response_class=Response, responses={200: {"content": {XLSX: {}}}})
def fill(plan: TenantPlan, file: HcmFile, db: Db, files: Files, user: CurrentUser) -> Response:
    """The same file with the targets in it, ready for HCM. Only target cells of villages in the plan change.

    The file is not kept: it also has the campaign's users with their passwords. Ask for it again instead.
    """
    filled = fill_hcm_file(db, files, get_settings(), plan, file, actor=user)
    return attachment(filled.name, filled.data, XLSX, no_store=True)
