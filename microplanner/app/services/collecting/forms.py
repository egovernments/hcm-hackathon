"""What a form asks, and the JSON Schema an answer must follow (docs/database.md, Ch 14.3).

Pure. The questions come from the columns of the campaign template, so an answer means the same as a column
of an uploaded file. A planner chooses which ones to ask and adds questions of their own; the layout and the
schema are always made here, never sent by a browser.
"""

from __future__ import annotations

from collections.abc import Iterable
from enum import StrEnum
from typing import Any, Self

from jsonschema import Draft202012Validator
from pydantic import BaseModel, ConfigDict, Field

from app.adapters.db.models import LocationLevel
from app.core.errors import InvalidInputError
from app.domain.profile import FormTemplate, Profile
from app.services.mapping.matching import looks_personal
from app.services.planning.fields import NAME_FIELDS, POINT_FIELDS, PlanFields
from app.utils.text import norm

SITE = "site"
OWN = "own_"  # the key of a question of the planner: own_1, own_2 ...
MAX_OWN = 20
MAX_OPTIONS = 20
MAX_SITES = 200
MAX_VILLAGES = 2000  # one health area has some dozens
NAME_LENGTH = 200
TEXT_LENGTH = 500
DIALECT = "https://json-schema.org/draft/2020-12/schema"

# What a number can be at most, by unit; a typing error is found in the field and not in the plan.
_LARGEST = {"people": 1_000_000, "km": 500}
_LARGEST_OTHER = 1_000_000
_DEGREES = {"lat": 90, "lon": 180}


class Kind(StrEnum):
    NUMBER = "number"
    TEXT = "text"
    CHOICE = "choice"
    YES_NO = "yes_no"
    DATE = "date"
    SITE = "site"  # one of the sites of the same answer


OWN_KINDS = (Kind.TEXT, Kind.NUMBER, Kind.CHOICE, Kind.YES_NO, Kind.DATE)


class Question(BaseModel):
    """One question, as the form shows it."""

    model_config = ConfigDict(extra="forbid")
    key: str  # a column of the campaign template, or own_1 ...
    label: str
    kind: Kind
    required: bool = False
    unit: str | None = None
    whole: bool = False  # a number of people, not 12.5
    minimum: float | None = None
    maximum: float | None = None
    options: list[str] = Field(default_factory=list)

    @property
    def is_own(self) -> bool:
        return self.key.startswith(OWN)


class Layout(BaseModel):
    """The questions in the order they are asked: first the sites, then every village."""

    model_config = ConfigDict(extra="forbid")
    sites: list[Question] = Field(default_factory=list)  # about each site, besides its name
    villages: list[Question]
    new_villages: list[Question]  # about a village HCM does not know: the same, and always where it is

    @property
    def asks_sites(self) -> bool:
        return any(q.kind is Kind.SITE for q in self.villages)

    @classmethod
    def load(cls, stored: dict[str, Any]) -> Self:
        # A form that was made before new villages had questions of their own.
        return cls.model_validate({"new_villages": stored["villages"]} | stored)


class OwnQuestion(BaseModel):
    """A question the campaign template does not have. The plan keeps the answer as extra information."""

    model_config = ConfigDict(extra="forbid")
    label: str = Field(min_length=1, max_length=60)
    kind: Kind
    required: bool = False
    options: list[str] = Field(default_factory=list, max_length=MAX_OPTIONS)


# ---------------------------------------------------------------- what can be asked
def questions_of(profile: Profile) -> dict[str, Question]:
    """Every column of the template a form can ask for, in the order its forms ask them. Not what the plan
    calculates by itself."""
    fields = PlanFields(profile)
    found = _askable(fields, LocationLevel.SETTLEMENT) | _askable(fields, LocationLevel.SITE)
    order = [key for form in profile.forms for key in form.fields if key in found]
    return {key: found[key] for key in dict.fromkeys([*order, *found])}


def site_questions(profile: Profile) -> set[str]:
    return set(_askable(PlanFields(profile), LocationLevel.SITE))


def _askable(fields: PlanFields, level: LocationLevel) -> dict[str, Question]:
    columns = fields.profile.columns
    calculated = {f.output for f in fields.profile.formulas} - set(fields.profile.required_columns)
    keys = [k for k in columns if k in fields.from_file(level) and k not in calculated]
    if level is LocationLevel.SETTLEMENT:  # in the order of the template
        keys = [k for k in columns if k in keys or k == SITE or k in POINT_FIELDS]
    return {key: _question(fields, key) for key in keys}


def _question(fields: PlanFields, key: str) -> Question:
    column = fields.profile.columns[key]
    label = column.label or key.replace("_", " ").capitalize()
    if key in NAME_FIELDS:
        return Question(key=key, label=label, kind=Kind.SITE)
    if column.type == "enum":
        return Question(key=key, label=label, kind=Kind.CHOICE, options=column.values)
    if column.type == "text":
        return Question(key=key, label=label, kind=Kind.TEXT)
    unit = fields.unit(key)
    whole = fields.is_counted(key)
    largest = _DEGREES.get(key) or _LARGEST.get(unit or "", _LARGEST_OTHER)
    return Question(
        key=key,
        label=label,
        kind=Kind.NUMBER,
        unit=unit,
        whole=whole,
        minimum=-largest if key in _DEGREES else 1 if whole else 0,
        maximum=largest,
    )


# ---------------------------------------------------------------- a form
def form_template(profile: Profile, code: str) -> FormTemplate:
    found = next((f for f in profile.forms if f.code == code), None)
    if found is None:
        offered = ", ".join(f.code for f in profile.forms) or "none"
        raise InvalidInputError(f"this campaign has no form {code!r}; it has: {offered}")
    return found


def make_layout(
    profile: Profile, fields: Iterable[str], required: Iterable[str], own: Iterable[OwnQuestion] = ()
) -> Layout:
    """Refuses a form that can't lead to a plan."""
    chosen, needed = set(fields), set(required)
    known, about_sites = questions_of(profile), site_questions(profile)
    if unknown := (chosen | needed) - known.keys():
        raise InvalidInputError(f"a form can't ask for: {', '.join(sorted(unknown))}")
    if not needed <= chosen:
        raise InvalidInputError("only a question of the form can be required")
    always = {f for f in profile.required_columns if f in known}
    if absent := always - chosen:
        raise InvalidInputError(f"a plan needs: {', '.join(known[f].label for f in sorted(absent))}")
    if chosen & about_sites and SITE not in chosen:
        raise InvalidInputError(f"questions about a site need the question {known[SITE].label!r}")
    if len(chosen.intersection(POINT_FIELDS)) == 1:
        raise InvalidInputError("ask for the latitude and the longitude together")
    asked = _ask(known, chosen, needed | always)
    own_questions = _own_questions(own, asked)
    position = set(POINT_FIELDS)  # HCM can say where a village is that it knows, but not where a new one is
    new = _ask(known, (chosen | position) - about_sites, needed | always | position)
    return Layout(
        sites=[q for q in asked if q.key in about_sites],
        villages=[q for q in asked if q.key not in about_sites] + own_questions,
        new_villages=new + own_questions,
    )


def _ask(known: dict[str, Question], chosen: set[str], required: set[str]) -> list[Question]:
    return [q.model_copy(update={"required": k in required}) for k, q in known.items() if k in chosen]


def _own_questions(own: Iterable[OwnQuestion], asked: list[Question]) -> list[Question]:
    questions: list[Question] = []
    taken = {norm(q.label) for q in asked}
    for number, new in enumerate(own, start=1):
        label = " ".join(new.label.split())
        if not label:
            raise InvalidInputError("give every question a text")
        if looks_personal(label):
            raise InvalidInputError(f"{label!r} asks for details of people, and the plan never keeps those")
        if norm(label) in taken:
            raise InvalidInputError(f"the form asks {label!r} twice")
        if new.kind not in OWN_KINDS:
            raise InvalidInputError(f"your own question can't be of the kind {new.kind.value!r}")
        taken.add(norm(label))
        options = _options(label, new) if new.kind is Kind.CHOICE else []
        limits = {"minimum": 0, "maximum": _LARGEST_OTHER} if new.kind is Kind.NUMBER else {}
        questions.append(
            Question(
                key=f"{OWN}{number}",
                label=label,
                kind=new.kind,
                required=new.required,
                options=options,
                **limits,
            )
        )
    if len(questions) > MAX_OWN:
        raise InvalidInputError(f"a form can have {MAX_OWN} questions of your own at most")
    return questions


def _options(label: str, question: OwnQuestion) -> list[str]:
    options = list(dict.fromkeys(text for o in question.options if (text := " ".join(o.split()))))
    if len(options) < 2:
        raise InvalidInputError(f"{label!r} needs at least two answers to choose from")
    if any(len(o) > NAME_LENGTH for o in options):
        raise InvalidInputError(f"an answer of {label!r} is too long")
    return options


# ---------------------------------------------------------------- the schema of an answer
def answer_schema(layout: Layout) -> dict[str, Any]:
    """JSON Schema (draft 2020-12). What it can't say, such as "every village", is in :mod:`.check`."""
    village = _village(layout.villages)
    name = {"type": "string", "minLength": 1, "maxLength": NAME_LENGTH}
    schema = {
        "$schema": DIALECT,
        "type": "object",
        "additionalProperties": False,
        "required": ["sites", "villages", "new_villages", "empty"],
        "properties": {
            "sites": {
                "type": "array",
                "maxItems": MAX_SITES if layout.asks_sites else 0,
                "items": _with_name(_object(layout.sites), name),
            },
            "villages": {  # by HCM code
                "type": "object",
                "maxProperties": MAX_VILLAGES,
                "additionalProperties": {"$ref": "#/$defs/village"},
            },
            "new_villages": {
                "type": "array",
                "maxItems": MAX_VILLAGES,
                "items": _with_name(_village(layout.new_villages), name),
            },
            "empty": {  # HCM codes of villages where nobody lives
                "type": "array",
                "maxItems": MAX_VILLAGES,
                "uniqueItems": True,
                "items": {"type": "string"},
            },
        },
        "$defs": {"village": village},
    }
    Draft202012Validator.check_schema(schema)
    return schema


def _village(questions: list[Question]) -> dict[str, Any]:
    village = _object(questions)
    if {q.key for q in questions} >= set(POINT_FIELDS):
        latitude, longitude = POINT_FIELDS
        village["dependentRequired"] = {latitude: [longitude], longitude: [latitude]}
    return village


def _object(questions: list[Question]) -> dict[str, Any]:
    return {
        "type": "object",
        "additionalProperties": False,
        "required": [q.key for q in questions if q.required],
        "properties": {q.key: _value(q) for q in questions},
    }


def _with_name(thing: dict[str, Any], name: dict[str, Any]) -> dict[str, Any]:
    return thing | {
        "required": ["name", *thing["required"]],
        "properties": {"name": name, **thing["properties"]},
    }


def _value(q: Question) -> dict[str, Any]:
    match q.kind:
        case Kind.NUMBER:
            limits = {"minimum": q.minimum, "maximum": q.maximum}
            kind = "integer" if q.whole else "number"
            value: dict[str, Any] = {"type": kind} | {k: v for k, v in limits.items() if v is not None}
        case Kind.CHOICE:
            value = {"type": "string", "enum": q.options}
        case Kind.YES_NO:
            value = {"type": "boolean"}
        case Kind.DATE:
            value = {"type": "string", "format": "date"}
        case Kind.SITE:
            value = {"type": "string", "minLength": 1, "maxLength": NAME_LENGTH}
        case Kind.TEXT:
            value = {"type": "string", "minLength": 1, "maxLength": TEXT_LENGTH}
    return {"title": q.label} | value
