"""Keep details of people out of sight (D8): hide them until a sheet is mapped, then remove them.

Mapping removes the cells of such a column, and brings them back after a wrong mark. The header stays, so the
user can see which column it was. The original file is kept in storage and never returned by the API; it is
what makes undoing possible.
"""

from __future__ import annotations

import re
from collections.abc import Collection, Iterable, Sequence
from typing import Any

from sqlalchemy import Text, cast, select, update
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import Session

from app.adapters.db.models import PERSONAL_DATA, FileSheet, SheetRow, UploadedFile
from app.adapters.file_readers import ReadLimits, read_bytes
from app.adapters.storage import FileStore
from app.core.config import Settings
from app.core.errors import ConflictError
from app.domain.profile import Profile
from app.services.mapping.matching import HEADER_SCAN_ROWS, GridRow, match_header

_EMAIL = re.compile(r"\S+@\S+\.\S+")
_PHONE = re.compile(r"\+?[\d\s().-]+")
_PHONE_MIN_DIGITS = 9
_DIGITS = re.compile(r"\d[\d\s().-]*")
_DECIMAL = re.compile(r"-?\d{1,3}\.\d+")  # a coordinate, not a phone number


def looks_like_contact(value: Any) -> bool:
    """A cell that is a phone number or an e-mail address, whatever its column is called."""
    if isinstance(value, float) and value.is_integer():
        value = int(value)  # Excel keeps a phone number as a number
    text = str(value).strip()
    if _DECIMAL.fullmatch(text):
        return False
    digits = sum(c.isdigit() for c in text)
    return bool(_EMAIL.search(text) or (digits >= _PHONE_MIN_DIGITS and _PHONE.fullmatch(text)))


def mentions_contact(text: str) -> bool:
    """A sentence with a phone number or an e-mail address in it: "ask Abc on 0800 000 0000"."""
    return looks_like_contact(text) or any(
        sum(c.isdigit() for c in run) >= _PHONE_MIN_DIGITS for run in _DIGITS.findall(text)
    )


def without_personal_cells(
    top: Iterable[GridRow], page: Sequence[GridRow], profile: Profile, *, auto_accept: float
) -> list[GridRow]:
    """The rows of ``page`` as they may be shown while nobody has said what the columns mean.

    ``top`` is the start of the sheet, where its header must be. Which row that is isn't known yet, so
    every cell there that reads like the header of a personal column hides what is below it.
    """
    hidden_below: dict[str, int] = {}
    for row in top:
        if row.number > HEADER_SCAN_ROWS:
            break
        for letter, value in row.cells.items():
            guess = match_header(value, profile)
            if guess.pick == PERSONAL_DATA and guess.score >= auto_accept:
                hidden_below.setdefault(letter, row.number)
    return [
        GridRow(
            row.number,
            {
                letter: value
                for letter, value in row.cells.items()
                if row.number <= hidden_below.get(letter, row.number) and not looks_like_contact(value)
            },
        )
        for row in page
    ]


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
