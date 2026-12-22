"""Campaign profile = the strategy template for a campaign type, as DATA (LAYER_DESIGN 2.2).

New campaign type => new JSON file in ``profiles/``, no code change.
"""

from __future__ import annotations

import json
from functools import lru_cache
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from microplanner.config import get_settings
from microplanner.domain.models import EntityKind


class ColumnDef(BaseModel):
    model_config = ConfigDict(extra="forbid")
    synonyms: list[str]
    type: str = "text"  # text | number | enum | drop
    level: str | None = None
    glossary: str | None = None


class FormulaDef(BaseModel):
    model_config = ConfigDict(extra="forbid")
    output: str
    level: EntityKind
    expression: str


class DerivedLookup(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str
    table: str
    key_field: str
    column: str
    level: EntityKind


class Profile(BaseModel):
    model_config = ConfigDict(extra="allow")

    profile_id: str
    version: int
    label: str
    levels: list[str]
    columns: dict[str, ColumnDef]
    required_columns: list[str]
    glossary: dict[str, dict[str, str]] = Field(default_factory=dict)
    assumptions: list[dict[str, Any]]
    defaults: dict[str, dict[str, Any]] = Field(default_factory=dict)
    lookups: dict[str, dict[str, Any]] = Field(default_factory=dict)
    derived_lookups: list[DerivedLookup] = Field(default_factory=list)
    formulas: list[FormulaDef]
    measures: list[dict[str, Any]] = Field(default_factory=list)
    totals_headline: list[str] = Field(default_factory=list)
    dictionary: dict[str, Any] = Field(default_factory=dict)
    suggestion_rules: dict[str, Any] = Field(default_factory=dict)

    def lookup(self, table: str, key: str, column: str) -> Any:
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
