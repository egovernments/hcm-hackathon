"""Campaign profile = the strategy template for one campaign type, as DATA (LAYER_DESIGN 2.2, D10).

New campaign type => new JSON file in ``profiles/``, no code change. What each key is for:

* ``columns``: the fields a microplan row can have (the target list for AI column mapping). Per field:
  ``description`` (shown to the AI), ``type`` (text | number | enum | drop), ``values`` (allowed codes for
  an enum, e.g. vehicles), ``default`` (used when the file has no value), ``hints`` (optional header
  examples; also used offline when the AI is unavailable), ``unit``.
  ``label``: how a form calls it.
* ``required_columns``: plan cannot be built without these.
* ``forms``: the forms a planner can start from to collect the data in the field (Ch 14): which columns
  they ask for, and which of them must be answered.
* ``assumptions``: strategy numbers (people per net...). EXAMPLES, always confirmed/edited by the user.
* ``lookups``: small reference tables, used in formulas via ``lookup('table', key, 'column')``. Every cell a
  formula can read becomes a rate of the plan, ``vehicle.motorbike.bales_per_trip``.
* ``rate_checks``: which submitted number shows the rate the file was made with (``of`` / ``field``).
* ``formulas``: the maths per level, in the safe formula language (services/calculation/formulas.py).
* ``measures``: which fields are exported as package Facts, under which generic code/section/unit.
  ``"total": false`` where adding up the places says nothing, e.g. days.
* ``hcm_target_columns``: which measure of a village goes into which target column of HCM's campaign file
  (its hidden key). Suggestions: the columns are set up per HCM tenant, so the user can change them.
* ``totals_headline``, ``dictionary``: labels for the package header and the UI.
* ``suggestion_rules``: parameters for the suggestion services (thresholds, candidates).
"""

from __future__ import annotations

import json
from enum import StrEnum
from functools import lru_cache
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from app.core.config import get_settings


class PlaceKind(StrEnum):
    """The template's words for the places that have numbers."""

    SETTLEMENT = "settlement"
    DELIVERY_POINT = "delivery_point"  # a site


class ColumnDef(BaseModel):
    model_config = ConfigDict(extra="forbid")
    description: str
    label: str | None = None
    type: Literal["text", "number", "enum", "drop"] = "text"
    level: str | None = None  # empty: a value of the settlement
    unit: str | None = None
    values: list[str] = Field(default_factory=list)  # allowed codes when type == "enum"
    default: Any = None
    hints: list[str] = Field(default_factory=list)


class FormulaDef(BaseModel):
    model_config = ConfigDict(extra="forbid")
    output: str
    level: PlaceKind
    expression: str


class RateCheck(BaseModel):
    """The households of the file show how many people per household it was made with."""

    model_config = ConfigDict(extra="forbid")
    rate: str  # "people_per_household"
    of: str  # "population"
    field: str  # "households"


class FormTemplate(BaseModel):
    """A form to start from. The planner changes a copy of it."""

    model_config = ConfigDict(extra="forbid")
    code: str
    label: str
    description: str
    fields: list[str]
    required: list[str]


class Profile(BaseModel):
    model_config = ConfigDict(extra="allow")

    profile_id: str
    version: int
    label: str
    levels: list[str]
    columns: dict[str, ColumnDef]
    required_columns: list[str]
    forms: list[FormTemplate] = Field(default_factory=list)
    assumptions: list[dict[str, Any]]
    lookups: dict[str, dict[str, Any]] = Field(default_factory=dict)
    formulas: list[FormulaDef]
    rate_checks: list[RateCheck] = Field(default_factory=list)
    measures: list[dict[str, Any]] = Field(default_factory=list)
    hcm_target_columns: dict[str, str] = Field(default_factory=dict)  # column key -> measure code
    totals_headline: list[str] = Field(default_factory=list)
    dictionary: dict[str, Any] = Field(default_factory=dict)
    suggestion_rules: dict[str, Any] = Field(default_factory=dict)

    def lookup(self, table: str, key: str, column: str) -> Any:
        """``lookup("vehicle", "tricycle", "bales_per_trip")`` -> 22; None if the row is missing."""
        spec = self.lookups[table]
        row = spec["rows"].get(key)
        if row is None:
            return None
        return row[spec["columns"].index(column)]


@lru_cache(maxsize=16)
def load_profile(profile_id: str) -> Profile:
    path = get_settings().profiles_dir / f"{profile_id}.json"
    if not path.is_file():
        raise KeyError(f"unknown campaign profile {profile_id!r}")
    return Profile.model_validate(json.loads(path.read_text(encoding="utf-8")))
