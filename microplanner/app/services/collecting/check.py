"""Is an answer complete and does it make sense? (docs/database.md, Ch 14.6)

Pure. The page of the field person says the same while they type; this is the check that counts, because
anybody can send anything. The JSON Schema of the form checks each value, the rest is about the whole answer.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Iterable, Iterator, Mapping
from typing import Annotated, Any, cast

from jsonschema import Draft202012Validator, FormatChecker
from jsonschema.exceptions import ValidationError
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, StrictStr

from app.services.collecting.forms import MAX_SITES, MAX_VILLAGES, TEXT_LENGTH, Layout
from app.services.mapping.personal_data import mentions_contact
from app.utils.text import norm

KEYS = 100  # per village: more than a form can ask
_KEY = r"^[A-Za-z0-9_.:-]{1,64}$"

Key = Annotated[str, Field(pattern=_KEY)]
Text = Annotated[StrictStr, Field(max_length=TEXT_LENGTH, pattern=r"^[^\x00]*$")]  # PostgreSQL has no NUL
Number = Annotated[float, Field(strict=True, allow_inf_nan=False)]
Value = StrictBool | StrictInt | Number | Text | None
Values = Annotated[dict[Key, Value], Field(max_length=KEYS)]


class Answers(BaseModel):
    """The shape of an answer. A draft needs nothing more: it can be half done and have typing errors."""

    model_config = ConfigDict(extra="forbid")
    sites: list[Values] = Field(default_factory=list, max_length=MAX_SITES)
    villages: dict[Key, Values] = Field(default_factory=dict, max_length=MAX_VILLAGES)  # by HCM code
    new_villages: list[Values] = Field(default_factory=list, max_length=MAX_VILLAGES)
    empty: list[Key] = Field(default_factory=list, max_length=MAX_VILLAGES)  # nobody lives there

    def tidy(self) -> dict[str, Any]:
        """Without what was left blank, and without spaces nobody meant."""
        empty = sorted(set(self.empty))
        return {
            "sites": [_tidy(s) for s in self.sites],
            "villages": {c: _tidy(v) for c, v in self.villages.items() if c not in empty},
            "new_villages": [_tidy(v) for v in self.new_villages],
            "empty": empty,
        }


def _tidy(values: Mapping[str, Value]) -> dict[str, Value]:
    clean = {k: " ".join(v.split()) if isinstance(v, str) else v for k, v in values.items()}
    return {k: v for k, v in clean.items() if v not in (None, "")}


def problems(
    answers: Mapping[str, Any], layout: Layout, schema: Mapping[str, Any], villages: Mapping[str, str]
) -> list[str]:
    """What is still wrong, in words. ``answers``: tidy. ``villages``: HCM code -> name, of this area."""
    checker = Draft202012Validator(schema, format_checker=FormatChecker(["date"]))
    words = _Words(answers, layout, villages)
    found = dict.fromkeys(words.of(error) for error in checker.iter_errors(answers))  # one for each question
    if found:
        return list(found)  # the other checks rely on the shape
    return [
        *_every_village(answers, villages),
        *_new_villages(answers, villages),
        *(_sites(answers) if layout.asks_sites else ()),
        *_contacts(answers, words),
    ]


def _every_village(answers: Mapping[str, Any], villages: Mapping[str, str]) -> Iterator[str]:
    answered, empty = answers["villages"].keys(), set(answers["empty"])
    for code in sorted((answered | empty) - villages.keys()):
        yield f"{code} is not a village of this health area"
    for code, name in villages.items():
        if code not in answered and code not in empty:
            yield f"{name}: not answered yet"
    if not answered and not answers["new_villages"]:
        yield "Somebody must live in at least one village"


def _new_villages(answers: Mapping[str, Any], villages: Mapping[str, str]) -> Iterator[str]:
    known = {norm(name) for name in villages.values()}
    for village in answers["new_villages"]:
        name = norm(village["name"])
        if name in known:
            yield f"{village['name']}: is in the list twice"
        known.add(name)


def _sites(answers: Mapping[str, Any]) -> Iterator[str]:
    names = Counter(norm(site["name"]) for site in answers["sites"])
    serving = {
        norm(village["site"])
        for village in (*answers["villages"].values(), *answers["new_villages"])
        if "site" in village
    }
    for site in answers["sites"]:
        if names[norm(site["name"])] > 1:
            yield f"{site['name']}: two sites have this name"
        elif norm(site["name"]) not in serving:
            yield f"{site['name']}: no village uses this site; choose it for a village, or remove it"
    if serving - names.keys():
        yield "A village has a site that is not in the list of sites"


def _contacts(answers: Mapping[str, Any], words: _Words) -> Iterator[str]:
    for where, values in words.places():
        for value in values.values():
            if isinstance(value, str) and mentions_contact(value):
                yield f"{where}: please leave out phone numbers and e-mail addresses"


class _Words:
    """Says where in the answer something is, as the person sees it."""

    def __init__(self, answers: Mapping[str, Any], layout: Layout, villages: Mapping[str, str]) -> None:
        self._answers, self._villages = answers, villages
        self._labels = {q.key: q.label for q in (*layout.sites, *layout.new_villages)} | {"name": "Name"}

    def places(self) -> Iterable[tuple[str, Mapping[str, Any]]]:
        for index, site in enumerate(self._answers["sites"]):
            yield self._named("sites", index), site
        for code, village in self._answers["villages"].items():
            yield self._villages.get(code, code), village
        for index, village in enumerate(self._answers["new_villages"]):
            yield self._named("new_villages", index), village

    def of(self, error: ValidationError) -> str:
        path = list(error.absolute_path)
        if len(path) < 2:
            return "The answer does not follow the form"
        part, item = path[0], path[1]
        where = self._villages.get(str(item), str(item)) if part == "villages" else self._named(part, item)
        if len(path) > 2:
            return f"{where}: {self._label(path[2])} {_why(error)}"
        if error.validator == "required":
            needed = cast(list[str], error.validator_value)
            answered = cast(dict[str, Any], error.instance)
            missing = [k for k in needed if k not in answered]
            return f"{where}: {', '.join(map(self._label, missing))} is missing"
        if error.validator == "dependentRequired":
            return f"{where}: a position needs the latitude and the longitude"
        return f"{where}: has an answer the form does not ask for"

    def _named(self, part: Any, index: Any) -> str:
        what = "Site" if part == "sites" else "New village"
        item = self._answers[part][index] if part in ("sites", "new_villages") else {}
        return str(item.get("name") or f"{what} {index + 1}") if isinstance(item, Mapping) else what

    def _label(self, key: Any) -> str:
        return self._labels.get(str(key), str(key))


def _why(error: ValidationError) -> str:
    match error.validator:
        case "type":
            kind = str(error.validator_value)
            return {"integer": "must be a whole number", "number": "must be a number"}.get(
                kind, "is not right"
            )
        case "minimum":
            return f"must be {error.validator_value:,} or more"
        case "maximum":
            return f"can't be more than {error.validator_value:,}"
        case "enum":
            return "must be one of the choices"
        case "format":
            return "must be a date"
        case _:
            return "is not right"
