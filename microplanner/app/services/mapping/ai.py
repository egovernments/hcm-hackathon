"""The two questions we ask Claude: what each column means, and what each category value means.

* Claude returns pointers and labels only, never numbers from the file (D2). Answers that point to a field,
  code or column that does not exist are thrown away here.
* It sees headers and the different category values. Never village names, populations or other cells.
* An unusable answer: None, and the caller goes on with the code's guesses. No answer at all raises
  :class:`LLMUnavailableError`, so the caller can stop asking.
"""

from __future__ import annotations

import json
import logging
from collections.abc import Mapping

from pydantic import BaseModel

from app.adapters.db.models import PERSONAL_DATA
from app.adapters.llm import LLMError, LLMProvider, LLMUnavailableError, load_prompt
from app.domain.profile import Profile
from app.services.mapping.matching import Guess

log = logging.getLogger(__name__)

HEADER_MAX = 200  # characters of one header sent
UNKNOWN = "unknown"


class ColumnAnswer(BaseModel):
    column: str  # the letter
    field: str
    confidence: float
    reason: str


class ColumnAnswers(BaseModel):
    columns: list[ColumnAnswer]
    unmapped: list[str]  # letters of columns that fit no field


class ValueAnswer(BaseModel):
    field: str
    raw: str
    code: str  # an allowed code or "unknown"
    confidence: float


class ValueAnswers(BaseModel):
    values: list[ValueAnswer]


def _percent(confidence: float) -> float:
    return round(min(max(confidence, 0.0), 1.0) * 100, 1)


def ask_columns(
    llm: LLMProvider | None, headers: Mapping[str, str | None], profile: Profile
) -> dict[str, Guess] | None:
    """Column letter -> what Claude says. A letter without a valid answer is left out."""
    asked = {letter: header[:HEADER_MAX] for letter, header in headers.items() if header}
    if llm is None or not asked:
        return None
    fields = {
        PERSONAL_DATA if c.type == "drop" else key: {"description": c.description, "examples": c.hints}
        for key, c in profile.columns.items()
    }
    prompt = json.dumps({"target_fields": fields, "columns": asked}, ensure_ascii=False)
    try:
        answer = llm.structured(system=load_prompt("map_columns"), prompt=prompt, schema=ColumnAnswers)
    except LLMUnavailableError:
        raise
    except LLMError as exc:
        log.warning("column mapping goes on without the AI: %s", exc)
        return None
    nothing_fits = {letter: Guess(None, 100.0) for letter in answer.unmapped if letter in asked}
    return nothing_fits | {
        a.column: Guess(a.field, _percent(a.confidence), a.reason)
        for a in answer.columns
        if a.column in asked and a.field in fields
    }


def ask_values(
    llm: LLMProvider | None, values: Mapping[str, list[str]], profile: Profile
) -> dict[tuple[str, str], Guess] | None:
    """(field, raw value) -> what Claude says."""
    if llm is None or not any(values.values()):
        return None
    question = {
        field: {"allowed_codes": profile.columns[field].values, "values_in_file": raws}
        for field, raws in values.items()
    }
    prompt = json.dumps(question, ensure_ascii=False)
    try:
        answer = llm.structured(system=load_prompt("map_values"), prompt=prompt, schema=ValueAnswers)
    except LLMUnavailableError:
        raise
    except LLMError as exc:
        log.warning("value mapping goes on without the AI: %s", exc)
        return None
    return {
        (a.field, a.raw): Guess(None if a.code == UNKNOWN else a.code, _percent(a.confidence))
        for a in answer.values
        if a.raw in values.get(a.field, [])
        and (a.code == UNKNOWN or a.code in profile.columns[a.field].values)
    }
