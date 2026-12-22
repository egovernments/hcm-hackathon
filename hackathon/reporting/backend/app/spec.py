"""The report spec: the one object that chat and the column picker both edit."""
from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .catalog import AREA_LEVELS, BY_KEY, DATASETS

MEASURE_KEYS = {k for k, c in BY_KEY.items() if c.kind != "dimension"}


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class AreaFilter(Strict):
    level: str
    names: list[str] = Field(min_length=1, max_length=50)

    @field_validator("level")
    @classmethod
    def known_level(cls, value):
        if value not in AREA_LEVELS:
            raise ValueError(f"Unknown area level: {value}")
        return value


class MeasureFilter(Strict):
    key: str
    op: Literal["<", "<=", ">", ">=", "="]
    value: float

    @field_validator("key")
    @classmethod
    def known_measure(cls, value):
        if value not in MEASURE_KEYS:
            raise ValueError(f"Only measures can be filtered this way, not: {value}")
        return value


class Sort(Strict):
    key: str
    dir: Literal["asc", "desc"] = "asc"


class ReportSpec(Strict):
    dataset: Literal["distribution", "child_list"] = "distribution"
    title: str = "Coverage report"
    columns: list[str] = Field(min_length=1)
    cycles: list[int] = []  # empty = latest cycle, or every cycle when "cycle" is a column
    area_filters: list[AreaFilter] = []
    measure_filters: list[MeasureFilter] = []
    last_days: int | None = Field(default=None, ge=1, le=366)
    date_from: date | None = None
    date_to: date | None = None
    sort: list[Sort] = []

    @model_validator(mode="after")
    def columns_belong_to_dataset(self):
        allowed = {c.key for c in DATASETS[self.dataset][1]}
        unknown = [c for c in self.columns if c not in allowed]
        if unknown:
            raise ValueError(f"Unknown columns for {self.dataset}: {', '.join(unknown)}")
        if self.dataset == "child_list" and self.measure_filters:
            raise ValueError("A children list cannot be filtered on totals such as coverage.")
        self.columns = list(dict.fromkeys(self.columns))
        return self
