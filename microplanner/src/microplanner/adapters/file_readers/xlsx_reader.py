"""XLSX/XLSM -> one RawSheet per worksheet (cached values, not formulas).

TODO(ingest owner):
* formula cells with no cached value (file saved by a non-Excel tool) -> issue
* merged cells (fill the merged range), hidden sheets, comments/dropdowns as mapping hints
"""

from __future__ import annotations

from pathlib import Path
from typing import ClassVar

from openpyxl import load_workbook

from microplanner.adapters.file_readers.base import RawSheet


class XlsxReader:
    extensions: ClassVar[tuple[str, ...]] = (".xlsx", ".xlsm")

    def read(self, file_id: str, path: Path) -> list[RawSheet]:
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
