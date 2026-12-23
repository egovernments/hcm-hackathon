"""Match headers to template fields and category values to codes (docs/database.md, Ch 4 and 5).

Pure functions: no database and no AI call. The AI's answers come in as :class:`Guess` objects.

Code is the quiet check on the AI, and the fallback when the AI is unavailable. Because a confident code
match can be ticked without anyone looking, it must be strict: the **whole** header has to look like a
known name. "Transport cost" is not a transport column. Finding the header *row* is more generous: there
it is enough that several cells in one row look familiar.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, replace
from typing import Any

from openpyxl.utils import column_index_from_string
from rapidfuzz import fuzz, process

from app.adapters.db.models import NOT_A_FIELD, PERSONAL_DATA, UNMAPPED, MappingMethod
from app.adapters.file_readers.base import is_blank
from app.domain.profile import Profile
from app.utils.numbers import to_number
from app.utils.text import words

HEADER_SCAN_ROWS = 30
HEADER_MIN_HITS = 2


@dataclass(frozen=True)
class GridRow:
    """One stored row: its Excel row number and its non-empty cells by column letter."""

    number: int
    cells: Mapping[str, Any]


@dataclass(frozen=True)
class Guess:
    """What one source (AI or code) says. ``pick`` None = nothing fits."""

    pick: str | None
    score: float  # 0-100
    reason: str | None = None


@dataclass(frozen=True)
class Decision:
    pick: str | None
    method: MappingMethod
    confirmed: bool


@dataclass(frozen=True)
class ColumnProposal:
    letter: str
    header: str | None  # None: the column has cells but no header
    field: str
    method: MappingMethod
    confirmed: bool
    rule: Guess
    ai: Guess | None
    # The header meant this field, but the cells say otherwise (see misfit()).
    rejected_field: str | None = None
    rejected_because: str | None = None


@dataclass(frozen=True)
class ValueProposal:
    field: str
    raw_value: str
    code: str | None
    method: MappingMethod
    confirmed: bool
    rule: Guess
    ai: Guess | None


# ---------------------------------------------------------------- code's own guess
_CONTACT = re.compile(r"\b(tele)?phone\b|\btel\b|\bmobile (no|number)\b|\be ?mail\b")
_YEAR = re.compile(r"\b(19|20)\d\d\b")
_PERSON_NAME = re.compile(
    r"\bnames? of (the )?(.* )?(head|chief|manager|supervisor|officer|person|contact|agent|nurse|volunteer)\b"
    r"|\b(head|chief|manager|supervisor|officer|person|contact|agent|nurse|volunteer)s? name\b"
    r"|\b(contact|focal|responsible|resource) person\b"
    r"|\bin ?charge\b|\bpersonne (de contact|responsable)\b|\bchef (de|du) (village|site|quartier)\b"
    r"|\bnom du (chef|responsable)\b"
)


def _field_names(profile: Profile) -> dict[str, str]:
    """Every known way to write a header -> the field. Personal data is one decision, whatever its key."""
    return {
        words(name): PERSONAL_DATA if column.type == "drop" else key
        for key, column in profile.columns.items()
        for name in [key, *column.hints]
    }


def looks_personal(header: Any) -> bool:
    """ "Phone of the site manager", "Contact person"; not "Village name" or "Number of supervisors"."""
    text = words(header)
    return bool(_CONTACT.search(text) or _PERSON_NAME.search(text))


def _closest(text: str, choices: Mapping[str, str], scorer: Any) -> Guess:
    if not text or not choices:
        return Guess(None, 0.0)
    if text in choices:
        return Guess(choices[text], 100.0)
    found = process.extractOne(text, choices.keys(), scorer=scorer)
    return Guess(choices[found[0]], round(float(found[1]), 1)) if found else Guess(None, 0.0)


def match_header(header: Any, profile: Profile) -> Guess:
    """Strict: extra words cost points, their order does not."""
    if looks_personal(header):
        return Guess(PERSONAL_DATA, 100.0)
    names = _field_names(profile)
    text = words(header)
    without_year = " ".join(_YEAR.sub(" ", text).split())  # "Pop 2026" is the population
    return _closest(text if text in names else without_year or text, names, fuzz.token_sort_ratio)


def value_key(raw: Any) -> str:
    """How values are compared and stored: "  Motor  Bike" -> "motor bike"."""
    return " ".join(str(raw).lower().split())


def match_value(raw_value: str, field: str, profile: Profile) -> Guess:
    """Strict too: "semi-urban" is not "urban", but "motor bike" is "motorbike"."""
    codes = {words(code): code for code in profile.columns[field].values}
    return _closest(words(raw_value), codes, fuzz.ratio)


def find_header_row(rows: Iterable[GridRow], profile: Profile, *, auto_accept: float) -> int | None:
    """Row number of the row (in the first 30) with the most cells that contain a known name."""
    names = _field_names(profile)
    best_row, best_hits = None, HEADER_MIN_HITS - 1
    for row in rows:
        if row.number > HEADER_SCAN_ROWS:
            break
        hits = sum(
            _closest(words(v), names, fuzz.token_set_ratio).score >= auto_accept for v in row.cells.values()
        )
        if hits > best_hits:
            best_row, best_hits = row.number, hits
    return best_row


# ---------------------------------------------------------------- AI and code together
def decide(rule: Guess, ai: Guess | None, *, ai_ran: bool, auto_accept: float) -> Decision:
    """The table in Ch 4.4. ``ai`` None with ``ai_ran``: the AI answered, but not (validly) for this one."""
    sure = rule.pick if rule.score >= auto_accept else None
    if ai is None:
        return Decision(sure, MappingMethod.RULE, confirmed=sure is not None and not ai_ran)
    if ai.pick is None:  # Claude read it and says nothing fits: code's guess does not overrule that
        return Decision(None, MappingMethod.AI, confirmed=sure is None)
    if ai.pick == sure:
        return Decision(ai.pick, MappingMethod.AI_AND_RULE, confirmed=True)
    return Decision(ai.pick, MappingMethod.AI, confirmed=False)


_TRUST = {MappingMethod.USER: 3, MappingMethod.AI_AND_RULE: 2, MappingMethod.AI: 1, MappingMethod.RULE: 0}


def _strength(column: ColumnProposal) -> tuple[int, float]:
    guess = column.rule if column.method is MappingMethod.RULE else column.ai
    return _TRUST[column.method], guess.score if guess else 0.0


def _one_column_per_field(columns: list[ColumnProposal]) -> list[ColumnProposal]:
    """Two columns claim one field: who decided counts before the score, so a code guess never beats Claude.

    If both claims are equally trusted, the better one stays but is not ticked: the user chooses.
    """
    claims: dict[str, list[ColumnProposal]] = {}
    for column in columns:
        if column.field not in NOT_A_FIELD:
            claims.setdefault(column.field, []).append(column)
    changed: dict[str, ColumnProposal] = {}
    for claimed in claims.values():
        if len(claimed) == 1:
            continue
        winner, *others = sorted(claimed, key=_strength, reverse=True)
        if _TRUST[others[0].method] == _TRUST[winner.method]:
            changed[winner.letter] = replace(winner, confirmed=False)
        for other in others:
            changed[other.letter] = replace(other, field=UNMAPPED, confirmed=False)
    return [changed.get(c.letter, c) for c in columns]


def headers_of(rows: Iterable[GridRow], header_row: int) -> dict[str, str | None]:
    """Column letter -> header, in sheet order. A column with cells below but no header gets None."""
    headers: dict[str, str | None] = {}
    for row in rows:
        if row.number == header_row:
            headers |= {letter: str(v).strip() for letter, v in row.cells.items() if not is_blank(v)}
        elif row.number > header_row:
            for letter in row.cells:
                headers.setdefault(letter, None)
    return dict(sorted(headers.items(), key=lambda item: column_index_from_string(item[0])))


def propose_columns(
    rows: list[GridRow],
    header_row: int,
    profile: Profile,
    ai_answers: Mapping[str, Guess] | None,
    *,
    auto_accept: float,
    max_category_values: int,
) -> list[ColumnProposal]:
    """One proposal per column. ``ai_answers`` by column letter; None = the AI was not available."""
    columns = []
    for letter, header in headers_of(rows, header_row).items():
        rule = match_header(header, profile) if header else Guess(None, 0.0)
        ai = ai_answers.get(letter) if ai_answers is not None else None
        decision = decide(rule, ai, ai_ran=ai_answers is not None, auto_accept=auto_accept)
        field, method, confirmed = decision.pick or UNMAPPED, decision.method, decision.confirmed
        if rule.pick == PERSONAL_DATA and rule.score >= auto_accept and field != PERSONAL_DATA:
            # One source is enough to protect people's data; the user can say otherwise.
            field, method, confirmed = PERSONAL_DATA, MappingMethod.RULE, False
        why = misfit(rows, header_row, letter, field, profile, max_category_values=max_category_values)
        rejected = field if why else None
        if why:
            field, confirmed = UNMAPPED, False
        columns.append(ColumnProposal(letter, header, field, method, confirmed, rule, ai, rejected, why))
    return _one_column_per_field(columns)


def misfit(
    rows: Iterable[GridRow],
    header_row: int,
    letter: str,
    field: str,
    profile: Profile,
    *,
    max_category_values: int,
) -> str | None:
    """Why the cells of a column cannot be this field, whatever its header says; None if they can."""
    column = profile.columns.get(field)
    if column is None or (field != "settlement" and column.type != "enum"):
        return None
    cells = [
        row.cells[letter] for row in rows if row.number > header_row and not is_blank(row.cells.get(letter))
    ]
    if field == "settlement":
        # "Villages: 12" in a summary is a count. As names they would become invented places.
        numbers = sum(to_number(cell) is not None for cell in cells)
        return f"column {letter} holds numbers, not village names" if numbers > len(cells) / 2 else None
    different = len({value_key(cell) for cell in cells})
    if different > max_category_values:
        return (
            f"column {letter} has {different} different values; a category has {max_category_values} at most"
        )
    return None


def propose_value(
    raw_value: str,
    field: str,
    profile: Profile,
    ai_answers: Mapping[tuple[str, str], Guess] | None,
    *,
    auto_accept: float,
) -> ValueProposal:
    """``ai_answers`` by (field, raw value); None = the AI was not available."""
    rule = match_value(raw_value, field, profile)
    ai = ai_answers.get((field, raw_value)) if ai_answers is not None else None
    decision = decide(rule, ai, ai_ran=ai_answers is not None, auto_accept=auto_accept)
    # "No code fits" is never ticked automatically: such villages miss a number later on.
    confirmed = decision.confirmed and decision.pick is not None
    return ValueProposal(field, raw_value, decision.pick, decision.method, confirmed, rule, ai)


def missing_required(fields: Iterable[str], profile: Profile) -> list[str]:
    present = set(fields)
    return [f for f in profile.required_columns if f not in present]
