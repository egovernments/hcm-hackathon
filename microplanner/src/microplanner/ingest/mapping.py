"""Recognise the table and map its columns to profile fields (Layer 1, step 3).

Order (cheapest first, D1/D2): saved template mapping -> synonyms + fuzzy (code) -> LLM for leftovers ->
human confirms. The LLM only answers "which header means which field" (pointers), never values.

TODO(mapping owner):
* template fingerprint + saved-mapping memory (loop L1): skip all of this for known templates
* multi-row / merged headers; more than one data table per sheet
"""

from __future__ import annotations

import re
import unicodedata
from typing import Any

from pydantic import BaseModel, ConfigDict, Field
from rapidfuzz import fuzz, process

from microplanner.domain.profile import Profile
from microplanner.ingest.reader import RawSheet
from microplanner.llm.base import LLMError, LLMProvider, load_prompt

HEADER_SCAN_ROWS = 30


def norm(text: Any) -> str:
    s = unicodedata.normalize("NFKD", str(text or "")).encode("ascii", "ignore").decode()
    return " ".join(re.sub(r"[_\-/]", " ", s.lower()).split())


class ColumnMap(BaseModel):
    model_config = ConfigDict(extra="forbid")
    col_index: int
    header: str
    field: str  # a profile column key, "pii" or "unmapped"
    score: float
    method: str  # synonym | llm | human
    confirmed: bool = False


class SheetMapping(BaseModel):
    model_config = ConfigDict(extra="forbid")
    file_id: str
    sheet: str
    header_row: int
    columns: list[ColumnMap]
    missing_required: list[str] = Field(default_factory=list)

    @property
    def needs_confirmation(self) -> bool:
        return bool(self.missing_required) or any(
            not c.confirmed and c.field != "unmapped" for c in self.columns
        )


class _LLMColumn(BaseModel):
    header: str
    field: str
    confidence: float
    reason: str


class _LLMMapping(BaseModel):
    columns: list[_LLMColumn]


def _synonym_index(profile: Profile) -> dict[str, str]:
    return {norm(s): key for key, col in profile.columns.items() for s in [key, *col.synonyms]}


def _match_header(header: str, index: dict[str, str]) -> tuple[str, float]:
    if not norm(header):
        return "unmapped", 0.0
    if norm(header) in index:  # exact synonym beats fuzzy (e.g. "Nom du site" is site, not pii "nom")
        return index[norm(header)], 100.0
    best = process.extractOne(norm(header), index.keys(), scorer=fuzz.token_set_ratio)
    if best is None:
        return "unmapped", 0.0
    return index[best[0]], float(best[1])


def map_sheet(
    sheet: RawSheet, profile: Profile, *, auto_accept: float, llm: LLMProvider | None = None
) -> SheetMapping | None:
    index = _synonym_index(profile)
    best_row, best_hits = -1, 0
    for r, row in enumerate(sheet.rows[:HEADER_SCAN_ROWS]):
        hits = sum(1 for v in row if _match_header(str(v or ""), index)[1] >= auto_accept)
        if hits > best_hits:
            best_row, best_hits = r, hits
    if best_hits < 2:
        return None  # not a data table we recognise

    columns: list[ColumnMap] = []
    for c, header in enumerate(sheet.rows[best_row]):
        if not norm(header):
            continue
        field, score = _match_header(str(header), index)
        ok = score >= auto_accept
        columns.append(
            ColumnMap(
                col_index=c,
                header=str(header),
                field=field if ok else "unmapped",
                score=score,
                method="synonym",
                confirmed=ok,
            )
        )

    leftovers = [c for c in columns if not c.confirmed]
    if leftovers and llm is not None:
        _ask_llm(leftovers, profile, llm)

    # one column per field: keep the highest score
    seen: dict[str, ColumnMap] = {}
    for col in sorted(columns, key=lambda c: -c.score):
        if col.field in seen and col.field not in {"pii", "unmapped"}:
            col.field, col.confirmed = "unmapped", False
        seen.setdefault(col.field, col)

    mapped = {c.field for c in columns}
    missing = [f for f in profile.required_columns if f not in mapped]
    return SheetMapping(
        file_id=sheet.file_id,
        sheet=sheet.sheet,
        header_row=best_row,
        columns=columns,
        missing_required=missing,
    )


def _ask_llm(leftovers: list[ColumnMap], profile: Profile, llm: LLMProvider) -> None:
    allowed = [*profile.columns.keys(), "unmapped"]
    prompt = f"Allowed target fields: {allowed}\nHeaders to map: {[c.header for c in leftovers]}"
    try:
        answer = llm.structured(system=load_prompt("map_columns"), prompt=prompt, schema=_LLMMapping)
    except LLMError:
        return  # AI unavailable: the human checkpoint will handle these columns
    by_header = {a.header: a for a in answer.columns}
    for col in leftovers:
        a = by_header.get(col.header)
        if a and a.field in allowed:  # guardrail: never accept a field outside the profile
            col.field, col.score, col.method = a.field, round(a.confidence * 100, 1), "llm"
            col.confirmed = False  # AI proposals always need a human OK


def best_mapping(
    sheets: list[RawSheet], profile: Profile, *, auto_accept: float, llm: LLMProvider | None = None
) -> list[SheetMapping]:
    """Return mappings for every sheet that looks like village-level data."""
    found = [m for s in sheets if (m := map_sheet(s, profile, auto_accept=auto_accept, llm=llm))]
    return sorted(found, key=lambda m: len(m.missing_required))
