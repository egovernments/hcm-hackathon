"""Master data: the standard figures of an organisation or country, as DATA (docs/database.md, Ch 9.10).

The campaign template is the recipe (what is calculated, 1 net per 2 people); the master data is what things
cost and how much work they take where the campaign runs (a truck per km, households a team covers in a
rural sparse area). A plan starts from both; the user changes the plan's copy, never the master data.

* ``tables``: small tables formulas read with ``lookup('table', key, 'column')``, in the same shape as the
  template's ``lookups``. A table here replaces the template's table of the same name.
  ``vehicle`` may say which ``roads`` each vehicle can use; the suggestions read that, formulas do not.
* ``rates``: single figures (``net_cost``). A key here replaces the template's assumption of the same key.
"""

from __future__ import annotations

import json
from functools import lru_cache
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.core.config import get_settings


class FigureTable(BaseModel):
    """``rows``: key -> one number per column, e.g. ``"truck_6t": [110, 1000]``."""

    model_config = ConfigDict(extra="forbid")

    category: str
    columns: list[str]
    rows: dict[str, list[float]]
    units: dict[str, str] = Field(default_factory=dict)
    roads: dict[str, list[str]] = Field(default_factory=dict)  # vehicle -> the access it can use

    @model_validator(mode="after")
    def _one_number_per_column(self) -> FigureTable:
        for key, row in self.rows.items():
            if len(row) != len(self.columns):
                raise ValueError(f"row {key!r} has {len(row)} numbers for {len(self.columns)} columns")
        return self

    def value(self, row: str, column: str) -> float | None:
        numbers = self.rows.get(row)
        return None if numbers is None else numbers[self.columns.index(column)]


class Figure(BaseModel):
    model_config = ConfigDict(extra="forbid")

    key: str
    value: float
    category: str
    unit: str | None = None
    note: str | None = None


class MasterDataDef(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str
    version: int
    label: str
    currency: str
    note: str | None = None
    tables: dict[str, FigureTable] = Field(default_factory=dict)
    rates: list[Figure] = Field(default_factory=list)

    def as_lookups(self) -> dict[str, dict[str, Any]]:
        """In the shape of the template's ``lookups``, so both are read the same way."""
        return {name: table.model_dump() for name, table in self.tables.items()}


@lru_cache(maxsize=16)
def load_master_data(code: str) -> MasterDataDef:
    """A file of ``app/master_data/`` by its code, without the database (tests, scripts)."""
    path = get_settings().master_data_dir / f"{code}.json"
    if not path.is_file():
        raise KeyError(f"unknown master data {code!r}")
    return MasterDataDef.model_validate(json.loads(path.read_text(encoding="utf-8")))
