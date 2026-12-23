"""Build small synthetic xlsx files in memory, so no binary fixtures are committed."""

from __future__ import annotations

import io
import re
import zipfile
from typing import Any

from openpyxl import Workbook
from openpyxl.styles import PatternFill

Rows = list[list[Any]]


def xlsx(sheets: dict[str, Rows], *, coloured_cell: str | None = None) -> bytes:
    """Formulas ("=...") are written without a saved result, as programs other than Excel do."""
    book = Workbook()
    book.remove(book.active)
    for name, rows in sheets.items():
        ws = book.create_sheet(name)
        for r, row in enumerate(rows, start=1):
            for c, value in enumerate(row, start=1):
                ws.cell(r, c, value)
        if coloured_cell:
            ws[coloured_cell].fill = PatternFill("solid", fgColor="FFFF00")
    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


def with_wrong_size_tag(data: bytes) -> bytes:
    """The same file, claiming that its first sheet is one cell big."""
    out = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(data)) as source, zipfile.ZipFile(out, "w") as target:
        for name in source.namelist():
            content = source.read(name)
            if name.endswith("sheet1.xml"):
                content, changed = re.subn(rb'<dimension ref="[^"]*"', b'<dimension ref="A1"', content)
                assert changed == 1
            target.writestr(name, content)
    return out.getvalue()


def ha_beta_2025() -> bytes:
    """F7/F8 of the story: "Villages" with 42 rows and 9 columns, "Notes" with 6 rows and 1 column."""
    headers = ["HA", "Site", "Village", "Pop", "Type", "Km", "Transport", "Road", "Remarks"]
    villages: Rows = [["HA Beta microplan 2025 (synthetic data)"], headers]
    villages += [
        ["HA Beta", "Site Beta 1", f"Village {i}", 100 + i, "Rural", i, "Boat", "Dirt", "ok"]
        for i in range(40)
    ]
    return xlsx({"Villages": villages, "Notes": [[f"Note {i}"] for i in range(1, 7)]})
