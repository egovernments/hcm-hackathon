"""The rows of the files a plan was built from, as the checks read them."""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.db.models import FileSheet, RowStatus, SheetRow, SheetStatus, SkipReason
from app.services.mapping.sheets import active_sheets, columns_by_sheet, fields_by_letter

_CELL = re.compile(r"([A-Z]+)(\d+)")


@dataclass(frozen=True, slots=True)
class SourceRow:
    id: str
    number: int
    status: RowStatus
    skip_reason: SkipReason | None
    cells: Mapping[str, Any]  # as typed, by column
    values: Mapping[str, Any]  # as cleaned, by field; empty for a skipped row


@dataclass(frozen=True)
class SourceSheet:
    sheet: FileSheet
    fields: Mapping[str, str]  # column -> field
    rows: Mapping[int, SourceRow]  # by row number, in order

    def column_of(self, field: str) -> str | None:
        return next((letter for letter, f in self.fields.items() if f == field), None)

    def at(self, cell: str) -> tuple[str | None, Any]:
        """What "D4" stands for in the mapping, and what is written there."""
        match = _CELL.fullmatch(cell)
        if match is None or int(match[2]) not in self.rows:
            return None, None
        return self.fields.get(match[1]), self.rows[int(match[2])].cells.get(match[1])


def load_source(session: Session, microplan_id: str) -> dict[str, SourceSheet]:
    """The sheets that feed the plan, by id."""
    sheets = {s.id: s for s in active_sheets(session, microplan_id) if s.status is SheetStatus.USED}
    columns = columns_by_sheet(session, sheets)
    rows: dict[str, dict[int, SourceRow]] = {id_: {} for id_ in sheets}
    stmt = (
        select(
            SheetRow.file_sheet_id,
            SheetRow.id,
            SheetRow.row_number,
            SheetRow.status,
            SheetRow.skip_reason,
            SheetRow.raw_cells,
            SheetRow.clean_values,
        )
        .where(SheetRow.file_sheet_id.in_(sheets))
        .order_by(SheetRow.row_number)
    )
    for sheet_id, id_, number, status, reason, cells, values in session.execute(stmt):
        rows[sheet_id][number] = SourceRow(id_, number, status, reason, cells, values or {})
    return {k: SourceSheet(s, fields_by_letter(columns[k]), rows[k]) for k, s in sheets.items()}
