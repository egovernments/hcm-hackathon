"""Read uploaded files into raw cell grids (Layer 1, step 2). Values only (D10): formulas are ignored.

TODO(ingest owner):
* detect formula cells that have no cached value (file saved by a non-Excel tool) -> issue
* merged cells, dropdowns and comments (useful hints for mapping)
"""

from __future__ import annotations

import csv
from pathlib import Path
from typing import Any

from openpyxl import load_workbook
from openpyxl.utils import get_column_letter
from pydantic import BaseModel, ConfigDict


class RawSheet(BaseModel):
    model_config = ConfigDict(extra="forbid")
    file_id: str
    sheet: str
    rows: list[list[Any]]  # rows[r][c] = cell value; r, c are 0-based

    def cell_ref(self, r: int, c: int) -> str:
        return f"{get_column_letter(c + 1)}{r + 1}"


def read_file(file_id: str, path: Path) -> list[RawSheet]:
    suffix = path.suffix.lower()
    if suffix == ".csv":
        with path.open(newline="", encoding="utf-8-sig") as fh:
            rows = [list(r) for r in csv.reader(fh)]
        return [RawSheet(file_id=file_id, sheet=path.stem, rows=rows)]
    if suffix in {".xlsx", ".xlsm"}:
        wb = load_workbook(path, data_only=True, read_only=True)
        try:
            return [
                RawSheet(
                    file_id=file_id, sheet=ws.title, rows=[list(r) for r in ws.iter_rows(values_only=True)]
                )
                for ws in wb.worksheets
            ]
        finally:
            wb.close()
    raise ValueError(f"unsupported file type {suffix!r} (supported: .xlsx, .xlsm, .csv)")
