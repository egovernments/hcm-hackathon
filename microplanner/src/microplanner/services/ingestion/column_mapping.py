"""Understand the table: which row is the header, which column is which field, and what the category
values mean (Layer 1, step 3).

AI-first, with code as a cross-check (D1/D2):

1. **Header row**: the row (in the first 30) whose cells best match the profile's field names/hints.
2. **Columns**: the AI maps every header to a profile field (pointers only, never values). Code also
   matches each header against the field names + ``hints``. When both agree the column is confirmed
   automatically; when they disagree, or the AI is unavailable and code is unsure, a human confirms.
3. **Category values** (``type: enum`` columns, e.g. transport "Motor bike" -> ``motorbike``): same
   pattern. The AI maps each distinct value to one of the field's allowed ``values``; code cross-checks.

If the AI is unavailable (no key, API down, offline tests) we fall back to code only. Nothing breaks;
the human checkpoint simply has more to confirm.

TODO(mapping owner):
* template fingerprint + saved-mapping memory (loop L1): skip the AI for a template seen before
* AI header-row detection for files whose headers match no hint; multi-row / merged headers
"""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, ConfigDict, Field
from rapidfuzz import fuzz, process

from microplanner.adapters.file_readers.base import RawSheet
from microplanner.adapters.llm.base import LLMError, LLMProvider, load_prompt
from microplanner.domain.profile import Profile
from microplanner.utils.text import norm

HEADER_SCAN_ROWS = 30
UNMAPPED = "unmapped"


# ------------------------------------------------------------------ output models
class ColumnMap(BaseModel):
    model_config = ConfigDict(extra="forbid")
    col_index: int
    header: str
    field: str  # a profile column key (incl. "pii") or "unmapped"
    score: float  # 0-100
    method: str  # rule | llm | llm+rule | human
    confirmed: bool = False
    rule_field: str | None = None  # what code alone suggested (shown to the human on disagreement)


class ValueMap(BaseModel):
    model_config = ConfigDict(extra="forbid")
    raw: str  # value as typed in the file, trimmed
    code: str | None  # one of the field's allowed values; None = not recognised
    score: float
    method: str  # rule | llm | llm+rule | human
    confirmed: bool = False


class SheetMapping(BaseModel):
    model_config = ConfigDict(extra="forbid")
    file_id: str
    sheet: str
    header_row: int  # 0-based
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
        return next((v for v in self.value_maps.get(field, []) if v.raw == raw), None)


# ------------------------------------------------------------------ AI answer schemas (pointers only)
class _AIColumn(BaseModel):
    header: str
    field: str
    confidence: float
    reason: str


class _AIColumns(BaseModel):
    columns: list[_AIColumn]


class _AIValue(BaseModel):
    field: str
    raw: str
    code: str  # an allowed value or "unknown"
    confidence: float


class _AIValues(BaseModel):
    values: list[_AIValue]


# ------------------------------------------------------------------ code matching (cross-check / fallback)
def _hint_index(profile: Profile) -> dict[str, str]:
    """normalised field name or hint -> field."""
    return {norm(h): key for key, col in profile.columns.items() for h in [key, *col.hints]}


def _best(text: str, choices: dict[str, str], scorer: Any = fuzz.token_set_ratio) -> tuple[str | None, float]:
    """Best choice for ``text``: exact normalised match = 100, else fuzzy (rapidfuzz ``scorer``).

    Headers use token_set_ratio (word order/extra words don't matter: "Village name" ~ "village").
    Category values use WRatio (handles spacing: "Motor bike" ~ "motorbike")."""
    t = norm(text)
    if not t or not choices:
        return None, 0.0
    if t in choices:
        return choices[t], 100.0
    found = process.extractOne(t, choices.keys(), scorer=scorer)
    return (choices[found[0]], float(found[1])) if found else (None, 0.0)


def _decide(
    *, rule: tuple[str | None, float], ai: tuple[str | None, float] | None, auto: float
) -> tuple[str | None, float, str, bool]:
    """Combine code and AI answers -> (choice, score, method, confirmed).

    AI available: take the AI's choice; auto-confirm only if code independently agrees with a high score.
    (If the AI says "nothing fits" but code is confident, keep code's choice for the human to check.)
    AI unavailable: take code's choice if confident, else nothing; confirmed = confident.
    """
    rule_pick, rule_score = rule
    confident = rule_pick is not None and rule_score >= auto
    if ai is None:
        return (rule_pick if confident else None), rule_score, "rule", confident
    ai_pick, ai_conf = ai
    if ai_pick is None and confident:
        return rule_pick, rule_score, "rule", False
    agree = confident and ai_pick == rule_pick
    return (
        ai_pick,
        (rule_score if agree else round(ai_conf * 100, 1)),
        ("llm+rule" if agree else "llm"),
        agree,
    )


def find_header_row(sheet: RawSheet, profile: Profile, *, auto_accept: float) -> int | None:
    """The row (within the first 30) with the most cells that look like field names; needs >= 2."""
    index = _hint_index(profile)
    best_row, best_hits = None, 1
    for r, row in enumerate(sheet.rows[:HEADER_SCAN_ROWS]):
        hits = sum(1 for v in row if _best(str(v or ""), index)[1] >= auto_accept)
        if hits > best_hits:
            best_row, best_hits = r, hits
    return best_row


# ------------------------------------------------------------------ AI calls
def _ai_columns(headers: list[str], profile: Profile, llm: LLMProvider | None) -> dict[str, _AIColumn] | None:
    if llm is None or not headers:
        return None
    fields = {k: {"description": c.description, "examples": c.hints} for k, c in profile.columns.items()}
    prompt = f"Target fields: {fields}\nAlso allowed: {UNMAPPED!r}\nHeaders to map: {headers}"
    try:
        answer = llm.structured(system=load_prompt("map_columns"), prompt=prompt, schema=_AIColumns)
    except LLMError:
        return None  # AI unavailable -> code only, human confirms the rest
    allowed = {*profile.columns, UNMAPPED}
    return {a.header: a for a in answer.columns if a.field in allowed}  # guardrail: drop invented fields


def _ai_values(
    todo: dict[str, list[str]], profile: Profile, llm: LLMProvider | None
) -> dict[tuple[str, str], _AIValue] | None:
    if llm is None or not todo:
        return None
    ask = {f: {"allowed": profile.columns[f].values, "values_in_file": raws} for f, raws in todo.items()}
    try:
        answer = llm.structured(system=load_prompt("map_values"), prompt=f"{ask}", schema=_AIValues)
    except LLMError:
        return None
    return {
        (a.field, a.raw): a
        for a in answer.values
        if a.field in todo and (a.code == "unknown" or a.code in profile.columns[a.field].values)
    }


# ------------------------------------------------------------------ public API
def map_sheet(
    sheet: RawSheet, profile: Profile, *, auto_accept: float, llm: LLMProvider | None = None
) -> SheetMapping | None:
    """Header row + column map + value maps for one sheet, or None if it is not a village table."""
    header_row = find_header_row(sheet, profile, auto_accept=auto_accept)
    if header_row is None:
        return None
    index = _hint_index(profile)
    headers = [(c, str(h)) for c, h in enumerate(sheet.rows[header_row]) if norm(h)]
    ai = _ai_columns([h for _, h in headers], profile, llm)

    columns: list[ColumnMap] = []
    for c, header in headers:
        rule = _best(header, index)
        ai_answer = None
        if ai is not None:
            a = ai.get(header)
            ai_answer = (None if a is None or a.field == UNMAPPED else a.field, a.confidence if a else 0.0)
        field, score, method, confirmed = _decide(rule=rule, ai=ai_answer, auto=auto_accept)
        columns.append(
            ColumnMap(
                col_index=c,
                header=header,
                field=field or UNMAPPED,
                score=score,
                method=method,
                confirmed=confirmed,
                rule_field=rule[0],
            )
        )
    _one_column_per_field(columns)

    mapping = SheetMapping(file_id=sheet.file_id, sheet=sheet.sheet, header_row=header_row, columns=columns)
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
    """For every enum column: each distinct value in the file -> one allowed code (or None)."""
    todo: dict[str, list[str]] = {}
    for col in mapping.columns:
        spec = profile.columns.get(col.field)
        if spec is None or spec.type != "enum":
            continue
        seen: dict[str, None] = {}  # ordered set of distinct values
        for row in sheet.rows[mapping.header_row + 1 :]:
            cell = row[col.col_index] if col.col_index < len(row) else None
            if cell not in (None, "") and str(cell).strip():
                seen[str(cell).strip()] = None
        todo[col.field] = list(seen)

    ai = _ai_values(todo, profile, llm)
    out: dict[str, list[ValueMap]] = {}
    for field, raws in todo.items():
        choices = {norm(v.replace("_", " ")): v for v in profile.columns[field].values}
        maps = []
        for raw in raws:
            ai_answer = None
            if ai is not None:
                a = ai.get((field, raw))
                ai_answer = (None if a is None or a.code == "unknown" else a.code, a.confidence if a else 0.0)
            code, score, method, confirmed = _decide(
                rule=_best(raw, choices, fuzz.WRatio), ai=ai_answer, auto=auto_accept
            )
            maps.append(ValueMap(raw=raw, code=code, score=score, method=method, confirmed=confirmed))
        out[field] = maps
    return out


def missing_required(mapping: SheetMapping, profile: Profile) -> list[str]:
    mapped = {c.field for c in mapping.columns}
    return [f for f in profile.required_columns if f not in mapped]


def best_mapping(
    sheets: list[RawSheet], profile: Profile, *, auto_accept: float, llm: LLMProvider | None = None
) -> list[SheetMapping]:
    """Mappings for every sheet that looks like village-level data, most complete first."""
    found = [m for s in sheets if (m := map_sheet(s, profile, auto_accept=auto_accept, llm=llm))]
    return sorted(found, key=lambda m: len(m.missing_required))


def _one_column_per_field(columns: list[ColumnMap]) -> None:
    """If two columns claim the same field, keep the higher score; the other becomes unmapped."""
    seen: set[str] = set()
    for col in sorted(columns, key=lambda c: -c.score):
        if col.field in seen and col.field not in {"pii", UNMAPPED}:
            col.field, col.confirmed = UNMAPPED, False
        seen.add(col.field)
