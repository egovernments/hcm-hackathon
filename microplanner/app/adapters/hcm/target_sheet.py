"""Read the target sheet of HCM's campaign file ("Boundary List": one row per village, one column per target).

HCM makes this file for a campaign and the user downloads it from the admin console. Row 1 is hidden and has
the technical key of each column, row 2 the label in the user's language, and the villages start in row 3.

The same file has a sheet with the campaign's users: names, phone numbers, passwords. Nothing of it may be
stored, logged or shown.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Any

from openpyxl.utils import get_column_letter

from app.adapters.file_readers import RawSheet, is_blank

BOUNDARY_CODE = "HCM_ADMIN_CONSOLE_BOUNDARY_CODE"
TARGET = "HCM_ADMIN_CONSOLE_TARGET"  # the first one; the others are TARGET_<...>
FIRST_DATA_ROW = 3


class NotATargetFileError(ValueError):
    """The message is shown to the user."""


@dataclass(frozen=True)
class TargetColumn:
    key: str
    label: str  # as the user sees it
    index: int  # 1: column A

    @property
    def letter(self) -> str:
        return str(get_column_letter(self.index))


@dataclass(frozen=True)
class TargetRow:
    number: int  # 1: the first row of the sheet
    boundary_code: str
    name: str
    values: dict[str, Any]  # column key -> what is there now; without the empty cells


@dataclass(frozen=True)
class TargetSheet:
    name: str
    columns: list[TargetColumn]
    rows: list[TargetRow]


def find_target_sheet(sheets: Iterable[RawSheet]) -> TargetSheet:
    found = [s for s in sheets if s.rows and _is_target_sheet(s.rows[0])]
    if len(found) != 1:
        raise NotATargetFileError(
            "This is not the campaign file of HCM: it needs exactly one sheet with the hidden columns "
            f"{BOUNDARY_CODE} and {TARGET}, and has {len(found)}. Download it again from HCM."
        )
    return _read(found[0])


def _is_target_sheet(keys: list[Any]) -> bool:
    return BOUNDARY_CODE in keys and any(map(_is_target, keys))


def _is_target(key: Any) -> bool:
    return isinstance(key, str) and (key == TARGET or key.startswith(f"{TARGET}_"))


def _read(sheet: RawSheet) -> TargetSheet:
    keys, *others = sheet.rows
    labels = others[0] if others else []
    code_at = keys.index(BOUNDARY_CODE)
    columns = [
        TargetColumn(key, str(_at(labels, i) or key), i + 1) for i, key in enumerate(keys) if _is_target(key)
    ]
    _refuse_repeated("column", [c.key for c in columns])
    rows = []
    for number, cells in enumerate(sheet.rows[FIRST_DATA_ROW - 1 :], start=FIRST_DATA_ROW):
        if is_blank(code := _at(cells, code_at)):
            continue
        # The columns before the code are the levels, from the country down to the village.
        name = next((str(v) for v in reversed(cells[:code_at]) if not is_blank(v)), "")
        values = {c.key: v for c in columns if not is_blank(v := _at(cells, c.index - 1))}
        rows.append(TargetRow(number, str(code).strip(), name, values))
    _refuse_repeated("boundary code", [r.boundary_code for r in rows])
    return TargetSheet(sheet.sheet, columns, rows)


def _at(cells: list[Any], index: int) -> Any:
    return cells[index] if index < len(cells) else None


def _refuse_repeated(what: str, values: list[str]) -> None:
    if repeated := [value for value, count in Counter(values).items() if count > 1]:
        raise NotATargetFileError(f"The {what} {repeated[0]} is in the file twice, and HCM refuses that.")
