"""Upload files to a microplan and look at their sheets and rows (Ch 2 and 3)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Form, Query, UploadFile, status

from app.api.deps import CurrentUser, Db, Files, SheetId, TenantPlan
from app.api.schemas import CODE_MAX, CODE_PATTERN, FileOut, RowsOut, SheetRowOut
from app.core.config import get_settings
from app.services.mapping.queries import shown_cells
from app.services.upload.queries import get_file, get_sheet, list_files, list_rows
from app.services.upload.receive import receive_file

router = APIRouter(prefix="/microplans/{microplan_id}", tags=["files"])
ReplacesFileId = Annotated[str | None, Form(max_length=CODE_MAX, pattern=CODE_PATTERN)]


@router.post("/files", response_model=FileOut, status_code=status.HTTP_201_CREATED)
def upload_file(
    *,
    plan: TenantPlan,
    file: UploadFile,
    db: Db,
    store: Files,
    user: CurrentUser,
    replaces_file_id: ReplacesFileId = None,
) -> FileOut:
    """One file per request (.csv, .tsv, .txt or .xlsx).

    A file that cannot be opened is recorded too: the answer is still 201, with ``status: "failed"`` and
    ``error_message``. Over the size limit: 413, and nothing is recorded.
    """
    received = receive_file(
        db,
        store,
        get_settings(),
        plan.id,
        original_name=file.filename or "",
        data=file.file.read(),
        actor=user,
        replaces_file_id=replaces_file_id,
    )
    return FileOut.from_view(get_file(db, plan.id, received.id))


@router.get("/files", response_model=list[FileOut])
def files(plan: TenantPlan, db: Db) -> list[FileOut]:
    return [FileOut.from_view(view) for view in list_files(db, plan.id)]


@router.get("/sheets/{sheet_id}/rows", response_model=RowsOut)
def rows(
    plan: TenantPlan,
    sheet_id: SheetId,
    db: Db,
    after: Annotated[int, Query(ge=0, le=2**31 - 1)] = 0,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
) -> RowsOut:
    """Rows in file order: as typed, and once the sheet is confirmed also the clean values or the reason
    a row was skipped. For the next page, pass ``next_after`` as ``after``.

    Cells with details of people are left out: until the sheet is mapped those that look like it (a header
    such as "Contact person", a phone number, an e-mail address), after that the ``personal_data`` columns."""
    sheet = get_sheet(db, plan.id, sheet_id)
    found = list_rows(db, sheet.id, after=after, limit=limit)
    cells = shown_cells(db, get_settings(), plan, sheet, found)
    page = [SheetRowOut.model_validate(r).model_copy(update={"raw_cells": cells[r.id]}) for r in found]
    more = bool(page) and page[-1].row_number < sheet.total_rows
    return RowsOut(
        file_sheet_id=sheet.id,
        total_rows=sheet.total_rows,
        rows=page,
        next_after=page[-1].row_number if more else None,
    )
