"""Read uploaded files, their sheets and their raw rows (docs/database.md, Ch 2.4 and 3)."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.db.models import FileSheet, FileStatus, SheetRow, UploadedFile
from app.core.errors import NotFoundError


@dataclass(frozen=True)
class FileView:
    """A file as the upload screen shows it."""

    file: UploadedFile
    sheets: list[FileSheet]
    duplicate_of_file_id: str | None  # an earlier file of this plan with the same bytes
    replaced_by_file_id: str | None  # set: kept for history, no longer used


def first_file_with(session: Session, microplan_id: str, sha256: str) -> UploadedFile | None:
    """The first usable file of the plan with exactly these bytes."""
    stmt = (
        select(UploadedFile)
        .where(
            UploadedFile.microplan_id == microplan_id,
            UploadedFile.sha256 == sha256,
            UploadedFile.status == FileStatus.OPENED,
        )
        .order_by(UploadedFile.created_at)
        .limit(1)
    )
    return session.scalar(stmt)


def replacement_of(session: Session, file_id: str) -> UploadedFile | None:
    """The corrected version of a file. A failed upload does not count: the old file stays in use."""
    stmt = select(UploadedFile).where(
        UploadedFile.replaces_file_id == file_id, UploadedFile.status == FileStatus.OPENED
    )
    return session.scalar(stmt)


def list_files(session: Session, microplan_id: str) -> list[FileView]:
    """Every upload of the plan, oldest first, including failed and replaced ones."""
    files = session.scalars(
        select(UploadedFile)
        .where(UploadedFile.microplan_id == microplan_id)
        .order_by(UploadedFile.created_at, UploadedFile.id)
    ).all()
    sheets: dict[str, list[FileSheet]] = defaultdict(list)
    for sheet in session.scalars(
        select(FileSheet).where(FileSheet.microplan_id == microplan_id).order_by(FileSheet.sheet_index)
    ):
        sheets[sheet.uploaded_file_id].append(sheet)

    usable = [f for f in files if f.status is FileStatus.OPENED]
    replaced_by = {f.replaces_file_id: f.id for f in usable if f.replaces_file_id}
    first_with: dict[str, str] = {}
    for f in usable:
        first_with.setdefault(f.sha256, f.id)
    return [
        FileView(
            file=f,
            sheets=sheets[f.id],
            duplicate_of_file_id=first if (first := first_with.get(f.sha256)) != f.id else None,
            replaced_by_file_id=replaced_by.get(f.id),
        )
        for f in files
    ]


def get_file(session: Session, microplan_id: str, file_id: str) -> FileView:
    for view in list_files(session, microplan_id):
        if view.file.id == file_id:
            return view
    raise NotFoundError(f"file {file_id!r} not found in microplan {microplan_id!r}")


def get_sheet(session: Session, microplan_id: str, sheet_id: str) -> FileSheet:
    sheet = session.get(FileSheet, sheet_id)
    if sheet is None or sheet.microplan_id != microplan_id:
        raise NotFoundError(f"sheet {sheet_id!r} not found in microplan {microplan_id!r}")
    return sheet


def list_rows(session: Session, sheet_id: str, *, after: int = 0, limit: int) -> list[SheetRow]:
    """Rows below row number ``after``, in file order."""
    stmt = (
        select(SheetRow)
        .where(SheetRow.file_sheet_id == sheet_id, SheetRow.row_number > after)
        .order_by(SheetRow.row_number)
        .limit(limit)
    )
    return list(session.scalars(stmt))
