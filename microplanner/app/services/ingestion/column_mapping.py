"""Column and value mapping for the in-memory pipeline (goes away in L5, see TEAM_PLAN.md).

The rules live in ``app.services.mapping``; this module only runs them on a file read into memory and
keeps the result in the pipeline's own shape.
"""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field

from app.adapters.db.models import NOT_A_FIELD, UNMAPPED, MappingMethod
from app.adapters.file_readers.base import RawSheet
from app.adapters.llm.base import LLMProvider, LLMUnavailableError
from app.core.config import get_settings
from app.domain.profile import Profile
from app.services.mapping import matching
from app.services.mapping.ai import ask_columns, ask_values
from app.services.mapping.clean_rows import CleanRow, clean_rows
from app.services.mapping.matching import GridRow, find_header_row, headers_of, propose_columns, value_key


class ColumnMap(BaseModel):
    model_config = ConfigDict(extra="forbid")
    letter: str
    header: str
    field: str  # a profile column key, "personal_data" or "unmapped"
    score: float  # 0-100
    method: MappingMethod
    confirmed: bool = False
    rule_field: str | None = None  # what code alone suggested (shown to the human on disagreement)


class ValueMap(BaseModel):
    model_config = ConfigDict(extra="forbid")
    raw: str  # lowercased, trimmed
    code: str | None  # one of the field's allowed values; None = not recognised
    score: float
    method: MappingMethod
    confirmed: bool = False


class SheetMapping(BaseModel):
    model_config = ConfigDict(extra="forbid")
    file_id: str
    sheet: str
    header_row: int  # as in Excel: the first row is 1
    columns: list[ColumnMap]
    value_maps: dict[str, list[ValueMap]] = Field(default_factory=dict)  # field -> maps
    missing_required: list[str] = Field(default_factory=list)

    @property
    def needs_confirmation(self) -> bool:
        return (
            bool(self.missing_required)
            or any(not c.confirmed and c.field != UNMAPPED for c in self.columns)
            or any(not v.confirmed for maps in self.value_maps.values() for v in maps)
        )

    def value_code(self, field: str, raw: str) -> ValueMap | None:
        return next((v for v in self.value_maps.get(field, []) if v.raw == value_key(raw)), None)


def grid_rows(sheet: RawSheet) -> list[GridRow]:
    return [GridRow(r + 1, sheet.cells_by_letter(r)) for r in range(len(sheet.rows))]


def rows_of(sheet: RawSheet, mapping: SheetMapping, profile: Profile) -> list[CleanRow]:
    def code_of(field: str, raw: str) -> str | None:
        value = mapping.value_code(field, raw)
        return value.code if value else None

    fields = {c.letter: c.field for c in mapping.columns if c.field not in NOT_A_FIELD}
    return clean_rows(grid_rows(sheet), mapping.header_row, fields, profile, code_of)


def map_sheet(
    sheet: RawSheet, profile: Profile, *, auto_accept: float, llm: LLMProvider | None = None
) -> SheetMapping | None:
    """Header row + column map + value maps for one sheet, or None if it is not a village table."""
    rows = grid_rows(sheet)
    header_row = find_header_row(rows, profile, auto_accept=auto_accept)
    if header_row is None:
        return None
    try:
        answers = ask_columns(llm, headers_of(rows, header_row), profile)
    except LLMUnavailableError:
        answers = None
    proposals = propose_columns(
        rows,
        header_row,
        profile,
        answers,
        auto_accept=auto_accept,
        max_category_values=get_settings().max_category_values,
    )
    mapping = SheetMapping(
        file_id=sheet.file_id,
        sheet=sheet.sheet,
        header_row=header_row,
        columns=[
            ColumnMap(
                letter=p.letter,
                header=p.header or "",
                field=p.field,
                score=(p.ai if p.ai and p.method is MappingMethod.AI else p.rule).score,
                method=p.method,
                confirmed=p.confirmed,
                rule_field=p.rule.pick,
            )
            for p in proposals
        ],
    )
    mapping.value_maps = map_values(sheet, mapping, profile, auto_accept=auto_accept, llm=llm)
    mapping.missing_required = missing_required(mapping, profile)
    return mapping


def map_values(
    sheet: RawSheet,
    mapping: SheetMapping,
    profile: Profile,
    *,
    auto_accept: float,
    llm: LLMProvider | None = None,
) -> dict[str, list[ValueMap]]:
    """For every category column: each different value in the kept rows -> one allowed code (or None)."""
    todo: dict[str, list[str]] = {}
    for row in rows_of(sheet, mapping, profile):
        for field, raw in row.categories.items():
            if raw not in todo.setdefault(field, []):
                todo[field].append(raw)
    try:
        answers = ask_values(llm, todo, profile)
    except LLMUnavailableError:
        answers = None
    out: dict[str, list[ValueMap]] = {}
    for field, raws in todo.items():
        found = [matching.propose_value(r, field, profile, answers, auto_accept=auto_accept) for r in raws]
        out[field] = [
            ValueMap(
                raw=p.raw_value,
                code=p.code,
                score=(p.ai if p.ai and p.method is MappingMethod.AI else p.rule).score,
                method=p.method,
                confirmed=p.confirmed,
            )
            for p in found
        ]
    return out


def missing_required(mapping: SheetMapping, profile: Profile) -> list[str]:
    return matching.missing_required((c.field for c in mapping.columns), profile)


def best_mapping(
    sheets: list[RawSheet], profile: Profile, *, auto_accept: float, llm: LLMProvider | None = None
) -> list[SheetMapping]:
    """Mappings for every sheet with a header, best first: nothing missing, then the most villages."""
    ranked = []
    for sheet in sheets:
        mapping = map_sheet(sheet, profile, auto_accept=auto_accept, llm=llm)
        if mapping is not None:
            kept = sum(row.kept for row in rows_of(sheet, mapping, profile))
            ranked.append((len(mapping.missing_required), -kept, mapping))
    ranked.sort(key=lambda item: item[:2])
    return [mapping for _, _, mapping in ranked]
