"""Receive one uploaded file (docs/database.md, Ch 2 and Ch 3 moment A).

The file is checked, opened, and saved with **every** row exactly as typed; nothing is interpreted yet.
A file that cannot be used is recorded too (``failed`` + the reason), so the user sees why. Its bytes are
not kept: a photo of a register, for example, may show names (D8).
"""

from __future__ import annotations

from functools import partial
from pathlib import PurePath
from typing import Any

from sqlalchemy import insert, select
from sqlalchemy.orm import Session

from app.adapters.db.models import (
    DataSource,
    FileSheet,
    FileStatus,
    FileType,
    IssueSeverity,
    IssueType,
    MicroplanStatus,
    RowStatus,
    SheetRow,
    UploadedFile,
)
from app.adapters.db.session import undo_on_failure
from app.adapters.file_readers import RawSheet, ReadLimits, UnreadableFileError, file_type_of, read_bytes
from app.adapters.storage import FileStore
from app.core.config import Settings
from app.core.errors import ConflictError, InvalidInputError, NotFoundError
from app.domain.actor import Actor
from app.services.history.change_log import record
from app.services.issues.commands import NewIssue, raise_issue, sync_issues
from app.services.mapping.issues import close_sheet_issues
from app.services.mapping.sheets import plan_profile, refresh_plan
from app.services.microplans.commands import change_status, get_microplan, lock_microplan
from app.services.upload.limits import check_size
from app.services.upload.queries import first_file_with, replacement_of
from app.utils.ids import row_id, sha256_bytes

NAME_MAX = 255
SHEETS_IN_MESSAGE = 5
CELLS_IN_EVIDENCE = 100  # per sheet

# While the engine runs, its input must not change; a final plan is closed (Ch 1).
ACCEPTS_FILES = {MicroplanStatus.DRAFT, MicroplanStatus.MAPPING_REVIEW, MicroplanStatus.ISSUE_REVIEW}


def receive_file(
    session: Session,
    store: FileStore,
    settings: Settings,
    microplan_id: str,
    *,
    original_name: str,
    data: bytes,
    actor: Actor,
    replaces_file_id: str | None = None,
) -> UploadedFile:
    check_size(data, settings)
    plan = lock_microplan(session, microplan_id)
    if plan.data_source is DataSource.COLLECT:
        raise ConflictError("this plan collects its data with a form; make another plan for files")
    if plan.status not in ACCEPTS_FILES:
        raise ConflictError(f"files cannot be added while the plan is {plan.status.value}")
    if replaces_file_id is not None:
        _check_replaceable(session, microplan_id, replaces_file_id)

    file_id = row_id("uf")
    name = _clean_name(original_name)
    sheets, error = _open(file_id, name, data, ReadLimits.from_settings(settings))
    supported = file_type_of(name)
    file_type = FileType(supported) if supported else None
    sha256 = sha256_bytes(data)
    duplicate = first_file_with(session, microplan_id, sha256)
    file = UploadedFile(
        id=file_id,
        microplan_id=microplan_id,
        original_name=name,
        file_type=file_type,
        size_bytes=len(data),
        sha256=sha256,
        storage_path=None if error else f"uploads/{microplan_id}/{file_id}.{file_type}",
        status=FileStatus.FAILED if error else FileStatus.OPENED,
        error_message=error,
        replaces_file_id=replaces_file_id,
        uploaded_by=actor.id,
    )
    session.add(file)
    session.flush()
    saved = [(save_sheet(session, file, index, sheet), sheet) for index, sheet in enumerate(sheets)]
    _report_formulas(session, file, saved)
    record(
        session,
        microplan_id,
        actor,
        "receive_files",
        target_table="uploaded_file",
        target_id=file_id,
        after=name,
        payload={
            "status": file.status.value,
            "error_message": error,
            "sha256": sha256,
            "size_bytes": len(data),
            "sheets": [{"sheet_name": s.sheet, "total_rows": len(s.rows)} for s in sheets],
            "replaces_file_id": replaces_file_id,
            "duplicate_of_file_id": duplicate.id if duplicate else None,
        },
    )
    if file.storage_path is None:
        return file

    if replaces_file_id is not None:
        _retire_sheets(session, microplan_id, replaces_file_id, name)
    if plan.status is not MicroplanStatus.MAPPING_REVIEW:
        change_status(session, microplan_id, MicroplanStatus.MAPPING_REVIEW, actor)
    undo_on_failure(session, partial(store.delete, file.storage_path))
    store.save(file.storage_path, data)
    return file


def _check_replaceable(session: Session, microplan_id: str, file_id: str) -> None:
    old = session.get(UploadedFile, file_id)
    if old is None or old.microplan_id != microplan_id:
        raise NotFoundError(f"file {file_id!r} not found in microplan {microplan_id!r}")
    if old.status is not FileStatus.OPENED:
        raise InvalidInputError("only a file that could be opened can be replaced; upload this one as new")
    if replacement := replacement_of(session, file_id):
        raise ConflictError(f"file {file_id} was already replaced by {replacement.id}; replace that one")


def _clean_name(original_name: str) -> str:
    """The bare file name: no folders, no control characters, bounded length (the extension is kept)."""
    bare = original_name.replace("\\", "/").rsplit("/", 1)[-1]
    name = "".join(ch for ch in bare if ch.isprintable()).strip() or "unnamed"
    if len(name) <= NAME_MAX:
        return name
    suffix = PurePath(name).suffix[:16]
    return name[: NAME_MAX - len(suffix)] + suffix


def _open(file_id: str, name: str, data: bytes, limits: ReadLimits) -> tuple[list[RawSheet], str | None]:
    """The sheets, or no sheets and the reason."""
    try:
        sheets = read_bytes(file_id, name, data, limits)
    except UnreadableFileError as exc:
        return [], str(exc)
    if not any(sheet.total_columns() for sheet in sheets):
        return [], "The file is empty"
    return sheets, None


def save_sheet(session: Session, file: UploadedFile, index: int, raw: RawSheet) -> FileSheet:
    """Every row exactly as it is; nothing is interpreted."""
    sheet = FileSheet(
        microplan_id=file.microplan_id,
        uploaded_file_id=file.id,
        sheet_name=raw.sheet,
        sheet_index=index,
        total_rows=len(raw.rows),
        total_columns=raw.total_columns(),
    )
    session.add(sheet)
    session.flush()
    rows: list[dict[str, Any]] = [
        {
            "id": f"{sheet.id}:{r + 1}",
            "microplan_id": file.microplan_id,
            "file_sheet_id": sheet.id,
            "row_number": r + 1,
            "raw_cells": raw.cells_by_letter(r),
            "status": RowStatus.PENDING,
        }
        for r in range(len(raw.rows))
    ]
    if rows:
        session.execute(insert(SheetRow), rows)
    return sheet


# ---------------------------------------------------------------- formulas without a saved result
FORMULA_RULE = "formula_without_value"


def _report_formulas(session: Session, file: UploadedFile, sheets: list[tuple[FileSheet, RawSheet]]) -> None:
    """These cells look blank to us but not to the user: say so instead of losing the numbers.

    One issue per file, because one action solves it for all sheets: save the file again in Excel.
    """
    affected = [(sheet, raw.formulas_without_value) for sheet, raw in sheets if raw.formulas_without_value]
    if not affected:
        return
    affected.sort(key=lambda item: len(item[1]), reverse=True)
    total = sum(len(cells) for _, cells in affected)
    names = [f'"{sheet.sheet_name}" ({len(cells)})' for sheet, cells in affected[:SHEETS_IN_MESSAGE]]
    if more := len(affected) - len(names):
        names.append(f"and {more} more")
    raise_issue(
        session,
        file.microplan_id,
        NewIssue(
            type=IssueType.PROBLEM,
            severity=IssueSeverity.WARNING,
            rule=FORMULA_RULE,
            message=(
                f"{file.original_name}: {total} formula cell(s) have no saved result and read as blank. "
                f"Affected sheets: {', '.join(names)}. Open the file in Excel, save it and upload that "
                "copy as a replacement."
            ),
            dedupe_key=f"{FORMULA_RULE}:{file.id}",
            evidence={
                "uploaded_file_id": file.id,
                "cell_count": total,
                "sheets": [
                    {
                        "file_sheet_id": sheet.id,
                        "sheet_name": sheet.sheet_name,
                        "cell_count": len(cells),
                        "cells": cells[:CELLS_IN_EVIDENCE],
                    }
                    for sheet, cells in affected
                ],
            },
        ),
    )


def _retire_sheets(session: Session, microplan_id: str, old_file_id: str, new_name: str) -> None:
    """Close the issues about the replaced file. If the new file has the same problem, it raises its own."""
    note = f"The file was replaced by {new_name}"
    sync_issues(
        session, microplan_id, [], rules=(FORMULA_RULE,), about={"uploaded_file_id": old_file_id}, note=note
    )
    for sheet in session.scalars(select(FileSheet).where(FileSheet.uploaded_file_id == old_file_id)).all():
        close_sheet_issues(session, sheet, note)
    plan = get_microplan(session, microplan_id)
    refresh_plan(session, plan, plan_profile(session, plan))
