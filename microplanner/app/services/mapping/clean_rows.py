"""Raw rows -> kept rows with clean values, or skipped rows with a reason (docs/database.md, Ch 3 moment B).

Pure: the same rows and the same mapping always give the same result, so it can be run again after any
change. Every row gets an answer; nothing is dropped silently.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field, replace
from typing import Any

from app.adapters.db.models import NOT_A_FIELD, RowStatus, SkipReason
from app.adapters.file_readers.base import is_blank
from app.domain.profile import PlaceKind, Profile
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
    # Set for a village without a number of people: the row is left out, but nobody should have to find out.
    uncounted: str | None = None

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
            cleaned = _clean_row(row, fields, profile, code_of, headers=headers, above=above)
            if cleaned.skip_reason is SkipReason.SUBTOTAL:
                _give_to_site(result, row, fields, profile, code_of)
            result.append(cleaned)
    return result


def _give_to_site(
    rows: list[CleanRow],
    total: GridRow,
    fields: Mapping[str, str],
    profile: Profile,
    code_of: CodeOf,
) -> None:
    """Many files write what a site has, such as its vehicle, once: in the row with its total.

    The village rows above it that say nothing themselves get it, like a value that is filled down.
    """
    block: list[int] = []
    for index in range(len(rows) - 1, -1, -1):
        if rows[index].kept:
            block.append(index)
        elif rows[index].skip_reason in (SkipReason.SUBTOTAL, SkipReason.HEADER):
            break
    sites = {norm(rows[index].values.get("site")) for index in block}
    labels = [norm(total.cells.get(letter)) for letter, f in fields.items() if f in LABEL_FIELDS]
    named = {rest for text in labels if (rest := _TOTAL.sub(" ", text).strip(" :"))}
    if len(sites) != 1 or sites == {""} or not named <= sites:
        return  # the total of a health area, or of everything
    for letter, f in fields.items():
        column, raw = profile.columns[f], total.cells.get(letter)
        if column.level != PlaceKind.DELIVERY_POINT or f in LABEL_FIELDS or is_blank(raw):
            continue
        value = read_cell(raw, f, profile, code_of)
        for index in block if value is not None else []:
            row = rows[index]
            if f not in row.values and f not in row.unreadable:
                rows[index] = replace(
                    row,
                    values=row.values | {f: value},
                    filled_down=row.filled_down | {f: f"{letter}{total.number}"},
                    categories=row.categories | ({f: value_key(raw)} if column.type == "enum" else {}),
                )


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
        # A name alone can be a note or a heading. With a distance or a site beside it, it is a village.
        is_village = len(typed) > 1 or bool(unreadable)
        return CleanRow(
            row.number,
            RowStatus.SKIPPED,
            SkipReason.NO_SETTLEMENT_OR_POPULATION,
            unreadable=unreadable,
            uncounted=values["settlement"] if is_village else None,
        )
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
