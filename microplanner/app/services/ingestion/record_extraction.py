"""Village records for the in-memory pipeline (goes away in L5, see TEAM_PLAN.md).

The rows are cleaned by ``app.services.mapping.clean_rows``. A *record* is one kept row:
``{"record_id": "F1:sheet:4", "values": {field: value}, "lineage": {field: Lineage}}``. Every value has a
:class:`Lineage` pointing at its exact cell, so the gate can prove nothing was invented (D2).
"""

from __future__ import annotations

from typing import Any

from app.adapters.db.models import NOT_A_FIELD, PERSONAL_DATA
from app.adapters.file_readers.base import RawSheet
from app.domain.models import Lineage
from app.domain.profile import Profile
from app.services.ingestion.column_mapping import SheetMapping, grid_rows, rows_of
from app.services.mapping.clean_rows import CleanRow
from app.utils.ids import new_id


def extract_records(sheet: RawSheet, mapping: SheetMapping, profile: Profile) -> dict[str, Any]:
    """Return {"records": [...], "excluded": [{file_id, sheet, row, reason}], "dropped_pii_cells": int}.

    Rows from the header up are not listed as excluded.
    """
    cells = {f"{letter}{row.number}": v for row in grid_rows(sheet) for letter, v in row.cells.items()}
    letters = {c.field: c.letter for c in mapping.columns if c.field not in NOT_A_FIELD}

    def lineage(row: CleanRow, field: str) -> dict[str, Any]:
        copied_from = row.filled_down.get(field)
        cell = copied_from or f"{letters[field]}{row.number}"
        kind = profile.columns[field].type
        transforms = {"number": ["to_number"], "enum": ["trim", "value_map"]}.get(kind, ["trim"])
        return Lineage(
            lineage_id=new_id("L"),
            file_id=sheet.file_id,
            sheet=sheet.sheet,
            cell=cell,
            raw=str(cells[cell]),
            transforms=[*transforms, *([f"fill_down:{copied_from}"] if copied_from else [])],
        ).model_dump(mode="json")

    records, excluded = [], []
    for row in rows_of(sheet, mapping, profile):
        if row.kept:
            records.append(
                {
                    "record_id": f"{sheet.file_id}:{sheet.sheet}:{row.number}",
                    "values": row.values,
                    "lineage": {f: lineage(row, f) for f in row.values},
                }
            )
        elif row.number > mapping.header_row and row.skip_reason:
            excluded.append(
                {
                    "file_id": sheet.file_id,
                    "sheet": sheet.sheet,
                    "row": row.number,
                    "reason": row.skip_reason.value,
                }
            )
    personal = {c.letter for c in mapping.columns if c.field == PERSONAL_DATA}
    dropped = sum(len(personal & r.cells.keys()) for r in grid_rows(sheet) if r.number > mapping.header_row)
    return {"records": records, "excluded": excluded, "dropped_pii_cells": dropped}
