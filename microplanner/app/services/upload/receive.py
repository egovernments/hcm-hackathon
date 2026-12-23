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
    FileSheet,
    FileStatus,
    FileType,
    IssueSeverity,
    IssueStatus,
    IssueType,
    Microplan,
    MicroplanStatus,
    RowStatus,
    SheetRow,
    UploadedFile,
)
from app.adapters.db.session import undo_on_failure
from app.adapters.file_readers import RawSheet, ReadLimits, UnreadableFileError, is_supported, read_bytes
from app.adapters.storage import FileStore
from app.core.config import Settings
from app.core.errors import ConflictError, InvalidInputError, NotFoundError, TooLargeError
from app.domain.actor import Actor
from app.services.history.change_log import record
from app.services.issues.commands import NewIssue, decide_issue, find_issue, raise_issue
from app.services.microplans.commands import change_status
from app.services.upload.queries import first_file_with, replacement_of
from app.utils.ids import row_id, sha256_bytes

NAME_MAX = 255
CELLS_IN_MESSAGE = 5
CELLS_IN_EVIDENCE = 100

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
    if len(data) > settings.max_upload_bytes:
        raise TooLargeError(f"the file is larger than {settings.max_upload_bytes // (1024 * 1024)} MB")
    plan = _lock_plan(session, microplan_id)
    if plan.status not in ACCEPTS_FILES:
        raise ConflictError(f"files cannot be added while the plan is {plan.status.value}")
    if replaces_file_id is not None:
        _check_replaceable(session, microplan_id, replaces_file_id)

    file_id = row_id("uf")
    name = _clean_name(original_name)
    sheets, error = _open(file_id, name, data, ReadLimits.from_settings(settings))
    file_type = FileType(PurePath(name).suffix.lower().lstrip(".")) if is_supported(name) else None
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
    for index, sheet in enumerate(sheets):
        _save_sheet(session, file, index, sheet)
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
        _close_formula_issues(session, microplan_id, replaces_file_id, name)
    if plan.status is not MicroplanStatus.MAPPING_REVIEW:
        change_status(session, microplan_id, MicroplanStatus.MAPPING_REVIEW, actor)
    undo_on_failure(session, partial(store.delete, file.storage_path))
    store.save(file.storage_path, data)
    return file


def _lock_plan(session: Session, microplan_id: str) -> Microplan:
    """Locked until the transaction ends, so uploads to one plan are handled one after another."""
    stmt = select(Microplan).where(Microplan.id == microplan_id).with_for_update()
    plan = session.scalar(stmt, execution_options={"populate_existing": True})
    if plan is None:
        raise NotFoundError(f"microplan {microplan_id!r} not found")
    return plan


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


def _save_sheet(session: Session, file: UploadedFile, index: int, raw: RawSheet) -> None:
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
    if raw.formulas_without_value:
        _raise_formula_issue(session, file, sheet, raw.formulas_without_value)


# ---------------------------------------------------------------- formulas without a saved result
FORMULA_RULE = "formula_without_value"


def _formula_key(sheet_id: str) -> str:
    return f"{FORMULA_RULE}:{sheet_id}"


def _raise_formula_issue(session: Session, file: UploadedFile, sheet: FileSheet, cells: list[str]) -> None:
    """These cells look blank to us but not to the user: say so instead of losing the numbers."""
    shown = ", ".join(cells[:CELLS_IN_MESSAGE]) + (", ..." if len(cells) > CELLS_IN_MESSAGE else "")
    raise_issue(
        session,
        file.microplan_id,
        NewIssue(
            type=IssueType.PROBLEM,
            severity=IssueSeverity.WARNING,
            rule=FORMULA_RULE,
            message=(
                f'{file.original_name}, sheet "{sheet.sheet_name}": {len(cells)} formula cell(s) have no '
                f"saved result and read as blank ({shown}). Open the file in Excel, save it and upload "
                "that copy as a replacement."
            ),
            dedupe_key=_formula_key(sheet.id),
            evidence={
                "uploaded_file_id": file.id,
                "file_sheet_id": sheet.id,
                "cell_count": len(cells),
                "cells": cells[:CELLS_IN_EVIDENCE],
            },
        ),
    )


def _close_formula_issues(session: Session, microplan_id: str, old_file_id: str, new_name: str) -> None:
    """The user did what the warning asked for. If the new file has the same gap, it raised its own."""
    sheet_ids = session.scalars(select(FileSheet.id).where(FileSheet.uploaded_file_id == old_file_id))
    for sheet_id in sheet_ids.all():
        issue = find_issue(session, microplan_id, _formula_key(sheet_id))
        if issue is not None and issue.status is IssueStatus.OPEN:
            note = f"The file was replaced by {new_name}"
            decide_issue(session, microplan_id, issue.id, "accepted", Actor.system(), note=note)
