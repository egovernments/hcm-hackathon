"""Campaign profile = the strategy template for one campaign type, as DATA (LAYER_DESIGN 2.2, D10).

New campaign type => new JSON file in ``profiles/``, no code change. What each key is for:

* ``columns``: the fields a microplan row can have (the target list for AI column mapping). Per field:
  ``description`` (shown to the AI), ``type`` (text | number | enum | drop), ``values`` (allowed codes for
  an enum, e.g. vehicles), ``default`` (used when the file has no value), ``hints`` (optional header
  examples; also used offline when the AI is unavailable), ``unit``.
* ``required_columns``: plan cannot be built without these.
* ``assumptions``: strategy numbers (people per net...). EXAMPLES, always confirmed/edited by the user.
* ``lookups``: small reference tables, used in formulas via ``lookup('table', key, 'column')``. Every cell a
  formula can read becomes a rate of the plan, ``vehicle.motorbike.bales_per_trip``.
* ``rate_checks``: which submitted number shows the rate the file was made with (``of`` / ``field``).
* ``formulas``: the maths per level, in the safe formula language (services/calculation/formulas.py).
* ``measures``: which fields are exported as package Facts, under which generic code/section/unit.
  ``"total": false`` where adding up the places says nothing, e.g. days.
* ``totals_headline``, ``dictionary``: labels for the package header and the UI.
* ``suggestion_rules``: parameters for the suggestion services (thresholds, candidates).
"""

from __future__ import annotations

import json
from functools import lru_cache
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from app.core.config import get_settings
from app.domain.models import EntityKind


class ColumnDef(BaseModel):
    model_config = ConfigDict(extra="forbid")
    description: str
    type: Literal["text", "number", "enum", "drop"] = "text"
    level: str | None = None  # empty: a value of the settlement
    unit: str | None = None
    values: list[str] = Field(default_factory=list)  # allowed codes when type == "enum"
    default: Any = None
    hints: list[str] = Field(default_factory=list)


class FormulaDef(BaseModel):
    model_config = ConfigDict(extra="forbid")
    output: str
    level: EntityKind
    expression: str


class RateCheck(BaseModel):
    """The households of the file show how many people per household it was made with."""

    model_config = ConfigDict(extra="forbid")
    rate: str  # "people_per_household"
    of: str  # "population"
    field: str  # "households"


class Profile(BaseModel):
    model_config = ConfigDict(extra="allow")

    profile_id: str
    version: int
    label: str
    levels: list[str]
    columns: dict[str, ColumnDef]
    required_columns: list[str]
    assumptions: list[dict[str, Any]]
    lookups: dict[str, dict[str, Any]] = Field(default_factory=dict)
    formulas: list[FormulaDef]
    rate_checks: list[RateCheck] = Field(default_factory=list)
    measures: list[dict[str, Any]] = Field(default_factory=list)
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

    def defaults_for(self, level: str) -> dict[str, Any]:
        """Default values of columns that belong to ``level``, e.g. {"transport_mode": "motorbike"}."""
        return {k: c.default for k, c in self.columns.items() if c.level == level and c.default is not None}


@lru_cache(maxsize=16)
def load_profile(profile_id: str) -> Profile:
    path = get_settings().profiles_dir / f"{profile_id}.json"
    if not path.is_file():
        raise KeyError(f"unknown campaign profile {profile_id!r}")
    return Profile.model_validate(json.loads(path.read_text(encoding="utf-8")))
