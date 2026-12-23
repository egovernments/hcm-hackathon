"""Build small synthetic xlsx files in memory, so no binary fixtures are committed."""

from __future__ import annotations

import io
import re
import zipfile
from collections.abc import Mapping, Sequence
from typing import Any

from openpyxl import Workbook
from openpyxl.styles import PatternFill

Rows = Sequence[Sequence[Any]]


def xlsx(sheets: Mapping[str, Rows], *, coloured_cell: str | None = None) -> bytes:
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


MICROPLAN_HEADERS = [
    "HEALTH CENTRE (CS)",
    "SITE name",
    "Villages/Neighbourhoods",
    "Village no.",
    "Population",
    "Number of households",
    "Number of nets (LLIN)",
    "Number of bales of 50",
    "Distance from site to village (km)",
    "Means of transporting nets from the health-centre store",
    "TRANSPORT COST (fuel per km x distance)",
    "TOTAL COST (transport + handling)",
    "NAME OF HEALTH-CENTRE HEAD",
    "PHONE NUMBER OF HEALTH-CENTRE HEAD",
]


def national_form() -> bytes:
    """A form with many tabs, like the ones countries use; everything in it is invented.

    Only "Microplan" lists villages. "Form" has the right headers but no rows, and in "By health centre"
    the column "Villages" is a count.
    """
    villages: list[list[Any]] = [["MICROPLAN (synthetic data)"], [], MICROPLAN_HEADERS]
    villages += [
        [
            "CS Alpha",
            "Site 1",
            "Kalgoa 1",
            1,
            900,
            170,
            450,
            9,
            0,
            "Motorbike",
            0,
            100,
            "Test Person",
            "000-1",
        ],
        [None, None, "Kalgoa 2", 2, 831, 157, 416, 9, 2, None, 500, 600, None, None],
        ["CS ALPHA TOTAL", None, None, None, 1731, 327, 866, 18],
        [
            "CS Beta",
            "Site 2",
            "Mouroum",
            1,
            1200,
            226,
            600,
            12,
            4,
            "Pickup",
            900,
            950,
            "Test Person",
            "000-2",
        ],
    ]
    return xlsx(
        {
            "Instructions": [["Fill in every yellow cell"]],
            "Form": [["Health area", "Village", "Population", "Total transport cost"], [], ["TOTAL"]],
            "By health centre": [
                ["Health centre (CS)", "Sites", "Villages", "Population"],
                ["CS Alpha", 1, 2, 1731],
                ["CS Beta", 1, 1, 1200],
            ],
            "Microplan": villages,
        }
    )


def hunsur() -> bytes:
    """Appendix A.3: sheet "Hunsur" as typed, and "Summary" with only totals."""
    headers = ["PHC Name", "Village Name", "Total Population", "0-5 Yrs", "Booth Location"]
    return xlsx(
        {
            "Hunsur": [
                ["Pulse Polio Microplan – Hunsur Taluk"],
                [*headers, "Mode of Transport", "Road Type"],
                ["Bilikere PHC", "Bilikere", "4,850", 610, "Govt School Bilikere", "Two Wheeler", "Pucca"],
                [None, "Hanagodu", "3,200", 405, "Anganwadi Hanagodu", "Auto", "Kutcha"],
                [None, "Hosa Colony", 900, 130, None, "By walk", "Kutcha"],
                [None, "PHC Total", "8,950", "1,145"],
            ],
            "Summary": [["Taluk", "Children"], ["Hunsur", "1,145"]],
        }
    )


def ha_beta_2025() -> bytes:
    """F7/F8 of the story: "Villages" with 42 rows and 9 columns, "Notes" with 6 rows and 1 column."""
    headers = ["HA", "Site", "Village", "Pop", "Type", "Km", "Transport", "Road", "Remarks"]
    villages: list[list[Any]] = [["HA Beta microplan 2025 (synthetic data)"], headers]
    villages += [
        ["HA Beta", "Site Beta 1", f"Village {i}", 100 + i, "Rural", i, "Boat", "Dirt", "ok"]
        for i in range(40)
    ]
    return xlsx({"Villages": villages, "Notes": [[f"Note {i}"] for i in range(1, 7)]})
