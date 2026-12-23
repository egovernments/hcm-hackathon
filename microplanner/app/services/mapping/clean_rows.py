"""Raw rows -> kept rows with clean values, or skipped rows with a reason (docs/database.md, Ch 3 moment B).

Pure: the same rows and the same mapping always give the same result, so it can be run again after any
change. Every row gets an answer; nothing is dropped silently.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field
from typing import Any

from app.adapters.db.models import NOT_A_FIELD, RowStatus, SkipReason
from app.adapters.file_readers.base import is_blank
from app.domain.profile import Profile
from app.services.mapping.matching import ColumnProposal, GridRow, value_key
from app.utils.numbers import to_number
from app.utils.text import norm

# Written once at the top of a block and left blank below it: a blank means "same as above".
# In order: a new value on one level ends the copying of every level after it.
FILL_DOWN_LEVELS = (("health_area",), ("site",), ("residence_type", "transport_mode"))
LABEL_FIELDS = ("settlement", "site", "health_area")
_TOTAL = re.compile(r"\b(sub ?)?totals?\b")

CodeOf = Callable[[str, str], str | None]  # (field, value key) -> code; None: no code fits


@dataclass(frozen=True)
class CleanRow:
    number: int
    status: RowStatus
    skip_reason: SkipReason | None = None
    values: dict[str, Any] = field(default_factory=dict)
    filled_down: dict[str, str] = field(default_factory=dict)  # field -> the cell it was copied from
    categories: dict[str, str] = field(default_factory=dict)  # category field -> value key
    unreadable: dict[str, str] = field(default_factory=dict)  # number field -> the cell

    @property
    def kept(self) -> bool:
        return self.status is RowStatus.KEPT


def clean_rows(
    rows: Iterable[GridRow],
    header_row: int,
    fields: Mapping[str, str],
    profile: Profile,
    code_of: CodeOf,
) -> list[CleanRow]:
    """``fields``: column letter -> template field, only for columns that feed one."""
    result = []
    headers: dict[str, Any] = {}
    above: dict[str, tuple[Any, str]] = {}  # fill-down field -> (typed value, its cell)
    for row in rows:
        if row.number < header_row:
            result.append(_skipped(row, SkipReason.ABOVE_HEADER))
        elif row.number == header_row:
            headers = {letter: norm(row.cells.get(letter)) for letter in fields}
            result.append(_skipped(row, SkipReason.HEADER))
        else:
            result.append(_clean_row(row, fields, profile, code_of, headers=headers, above=above))
    return result


NO_HEADER = "No header found"
NO_VILLAGES = "No village rows below the header"
# Without these there is nothing to plan for: the sheet is a summary, a budget, notes...
ESSENTIAL_FIELDS = ("settlement", "population")


def why_ignore(
    rows: list[GridRow],
    header_row: int | None,
    columns: list[ColumnProposal],
    profile: Profile,
) -> str | None:
    """Why a sheet should not feed the plan; None if it is a list of villages."""
    if header_row is None:
        return NO_HEADER
    fields = {c.letter: c.field for c in columns if c.field not in NOT_A_FIELD}
    absent = [f for f in ESSENTIAL_FIELDS if f not in fields.values()]
    for c in columns:
        if c.rejected_field in absent and c.rejected_because:
            return c.rejected_because[0].upper() + c.rejected_because[1:]
    if absent:
        return f"No column for {' and '.join(absent)}"
    villages = any(row.kept for row in clean_rows(rows, header_row, fields, profile, lambda *_: None))
    return None if villages else NO_VILLAGES


def _skipped(row: GridRow, reason: SkipReason, unreadable: dict[str, str] | None = None) -> CleanRow:
    return CleanRow(row.number, RowStatus.SKIPPED, reason, unreadable=unreadable or {})


def read_cell(raw: Any, field: str, profile: Profile, code_of: CodeOf) -> Any | None:
    """What a cell means for this field; None if it should be a number and is not."""
    kind = profile.columns[field].type
    if kind == "number":
        return to_number(raw)
    if kind == "enum":
        return code_of(field, value_key(raw)) or _text(raw)  # no code: keep what was typed (Ch 5.6)
    return _text(raw)


def _clean_row(
    row: GridRow,
    fields: Mapping[str, str],
    profile: Profile,
    code_of: CodeOf,
    *,
    headers: Mapping[str, Any],
    above: dict[str, tuple[Any, str]],
) -> CleanRow:
    typed = {
        f: (row.cells[letter], f"{letter}{row.number}")
        for letter, f in fields.items()
        if not is_blank(row.cells.get(letter))
    }
    if all(is_blank(v) for v in row.cells.values()):
        return _skipped(row, SkipReason.EMPTY)
    if typed and all(norm(row.cells.get(x)) in ("", headers[x]) for x in fields):
        return _skipped(row, SkipReason.HEADER)  # the header again, e.g. at the top of a printed page
    if any(_TOTAL.search(norm(typed[f][0])) for f in LABEL_FIELDS if f in typed):
        return _skipped(row, SkipReason.SUBTOTAL)

    copied = _fill_down(typed, above)
    values: dict[str, Any] = {}
    categories: dict[str, str] = {}
    unreadable: dict[str, str] = {}
    for f, (raw, cell) in {**typed, **copied}.items():
        value = read_cell(raw, f, profile, code_of)
        if value is None:
            unreadable[f] = cell
        else:
            values[f] = value
        if profile.columns[f].type == "enum":
            categories[f] = value_key(raw)

    if "settlement" not in values:
        return _skipped(row, SkipReason.NO_SETTLEMENT_OR_POPULATION)  # not a village: a note, a heading
    if "population" not in values:
        return _skipped(row, SkipReason.NO_SETTLEMENT_OR_POPULATION, unreadable)
    return CleanRow(
        row.number,
        RowStatus.KEPT,
        values=values,
        filled_down={f: cell for f, (_, cell) in copied.items()},
        categories=categories,
        unreadable=unreadable,
    )


def _fill_down(
    typed: Mapping[str, tuple[Any, str]], above: dict[str, tuple[Any, str]]
) -> dict[str, tuple[Any, str]]:
    """The values this row takes from above. Updates ``above`` with the ones typed here."""
    new_block = False
    for level in FILL_DOWN_LEVELS:
        if new_block:
            for f in level:
                above.pop(f, None)
        for f in level:
            if f in typed:
                new_block |= f in above and value_key(above[f][0]) != value_key(typed[f][0])
                above[f] = typed[f]
    return {f: above[f] for level in FILL_DOWN_LEVELS for f in level if f in above and f not in typed}


def _text(raw: Any) -> str:
    if isinstance(raw, float) and raw.is_integer():
        raw = int(raw)  # Excel stores "Ward 7" typed as 7 as 7.0
    return " ".join(str(raw).split())
