"""An invented campaign file with the layout of HCM's "unified template" for bed nets.

Everything in it is made up. Like the real one it has hidden keys in row 1, labels in row 2, a sheet of the
campaign's users with passwords, hidden sheets, dropdowns, comments, colours and a locked "Boundary List".
"""

from __future__ import annotations

import io
from collections.abc import Sequence
from secrets import token_hex
from typing import Any

from openpyxl import Workbook
from openpyxl.comments import Comment
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import PatternFill, Protection
from openpyxl.workbook.defined_name import DefinedName
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.worksheet.worksheet import Worksheet

SHEET = "Boundary List"
CODE, ROW_ID = "HCM_ADMIN_CONSOLE_BOUNDARY_CODE", "HCM_ADMIN_CONSOLE____ROW_ID"
HOUSEHOLDS = "HCM_ADMIN_CONSOLE_TARGET"
PEOPLE = "HCM_ADMIN_CONSOLE_TARGET_BEDNET_COLUMN_2"
NETS = "HCM_ADMIN_CONSOLE_TARGET_BEDNET_COLUMN_3"
TARGETS = {
    HOUSEHOLDS: "Household Target at village level (Mandatory)",
    PEOPLE: "Target Population",
    NETS: "Number of Bednets to be distributed",
}
LEVELS = ["DEMO_DISTRICT", "DEMO_HEALTHAREA", "DEMO_VILLAGE"]
PASSWORD, PERSON = "Invented@123", "Test Person"

# Health area, village, code: the HCM tree of the tests, and one village of another district.
VILLAGES = [
    ("HA Alpha", "Kalgoa 1", "TST_A_V1"),
    ("HA Alpha", "Kalgoa 2", "TST_A_V2"),
    ("HA Alpha", "Dembé", "TST_A_V3"),
    ("HA Beta", "Mouroum", "TST_B_V1"),
    ("HA Beta", "Tikem-Nord", "TST_B_V2"),
    ("HA Beta", "Tikem Sud", "TST_B_V3"),
    ("HA Gamma", "Far Away", "TST_C_V1"),
]


def hcm_file(
    villages: Sequence[tuple[str, str, str]] = VILLAGES,
    *,
    targets: dict[str, dict[str, Any]] | None = None,
    columns: dict[str, str] | None = None,
) -> bytes:
    """``targets``: what is filled in already, by code and column key."""
    book = Workbook()
    book.remove(book.active)
    _facilities(book.create_sheet("Facilities List"))
    _users(book.create_sheet("User List"))
    lookup = book.create_sheet("_h_SimpleLookup_h_")
    lookup.append(["Test District#HA Alpha", "Kalgoa 1", "Kalgoa 2"])
    lookup.sheet_state = "hidden"
    book.defined_names["_hL1"] = DefinedName("_hL1", attr_text="'_h_SimpleLookup_h_'!$B$1:$C$1")
    _boundaries(book.create_sheet(SHEET), villages, targets or {}, columns or TARGETS)
    meta = book.create_sheet("_h_Meta_h_")
    meta["A1"] = "00000000-0000-0000-0000-000000000000"
    meta.sheet_state = "hidden"
    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


def _header(ws: Worksheet, columns: dict[str, str]) -> None:
    ws.append(list(columns))
    ws.append(list(columns.values()))
    ws.row_dimensions[1].hidden = True
    ws.freeze_panes = "A3"


def _facilities(ws: Worksheet) -> None:
    _header(ws, dict.fromkeys(LEVELS, "Level") | {CODE: "Service Boundary Code", "FACILITY_NAME": "Name"})
    ws.append(["Test District", "HA Alpha", None, "TST_HA_A", "Store Alpha"])
    dropdown = DataValidation(type="list", formula1="_hL1")
    dropdown.add("C3:C100")
    ws.add_data_validation(dropdown)


def _users(ws: Worksheet) -> None:
    _header(
        ws, {CODE: "Service Boundary Code", "NAME": "Name", "PHONE": "Phone Number", "Password": "Password"}
    )
    ws.append(["TST_HA_A", PERSON, 0, PASSWORD])


def _boundaries(
    ws: Worksheet,
    villages: Sequence[tuple[str, str, str]],
    targets: dict[str, dict[str, Any]],
    columns: dict[str, str],
) -> None:
    levels = dict(zip(LEVELS, ("District", "Health Area", "Village"), strict=True))
    _header(ws, levels | {CODE: "Service Boundary Code"} | columns | {ROW_ID: ""})
    first = len(levels) + 2  # the first target column
    for number, (area, village, code) in enumerate(villages, start=3):
        filled = targets.get(code, {})
        ws.append(
            ["Test District", area, village, code, *(filled.get(key) for key in columns), f"row-{number}"]
        )
        for cell in ws[number][first - 1 : first - 1 + len(columns)]:
            cell.protection = Protection(locked=False)  # the user may type here, and only here
    ws.cell(2, first).comment = Comment("Only whole numbers", "HCM")
    red = PatternFill("solid", bgColor="FF0000")
    ws.conditional_formatting.add("E3:G100", FormulaRule(formula=['AND(E3<>"",E3<1)'], fill=red))
    ws.protection.sheet = True
    ws.protection.password = token_hex(4)  # the app never needs it
