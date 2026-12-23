"""Remove the cells of a column with details of people, and bring them back after a wrong mark (D8).

The header stays, so the user can see which column it was. The original file is kept in storage and never
returned by the API; it is what makes undoing possible.
"""

from __future__ import annotations

from collections.abc import Collection

from sqlalchemy import Text, cast, select, update
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import Session

from app.adapters.db.models import FileSheet, SheetRow, UploadedFile
from app.adapters.file_readers import ReadLimits, read_bytes
from app.adapters.storage import FileStore
from app.core.config import Settings
from app.core.errors import ConflictError


def remove_cells(session: Session, sheet: FileSheet, letters: Collection[str]) -> None:
    """Below the header row, in every row of the sheet."""
    if not letters or sheet.header_row_number is None:
        return
    session.execute(
        update(SheetRow)
        .where(SheetRow.file_sheet_id == sheet.id, SheetRow.row_number > sheet.header_row_number)
        .values(raw_cells=SheetRow.raw_cells.op("-")(cast(list(letters), ARRAY(Text))))
        .execution_options(synchronize_session=False)
    )


def restore_cells(
    session: Session, store: FileStore, settings: Settings, sheet: FileSheet, letters: Collection[str]
) -> None:
    """Read the columns again from the stored file."""
    if not letters:
        return
    file = session.get_one(UploadedFile, sheet.uploaded_file_id)
    assert file.storage_path is not None  # only opened files have sheets
    try:
        data = store.read(file.storage_path)
    except FileNotFoundError as exc:
        raise ConflictError(
            "the original file is no longer stored, so the removed cells can't come back; upload it again"
        ) from exc
    grid = read_bytes(file.id, file.original_name, data, ReadLimits.from_settings(settings))[
        sheet.sheet_index
    ]
    stmt = select(SheetRow.row_number, SheetRow.raw_cells).where(SheetRow.file_sheet_id == sheet.id)
    changes = []
    for number, cells in session.execute(stmt):
        original = grid.cells_by_letter(number - 1)
        if back := {x: original[x] for x in letters if x in original}:
            changes.append({"id": f"{sheet.id}:{number}", "raw_cells": cells | back})
    if changes:
        session.execute(update(SheetRow), changes)
