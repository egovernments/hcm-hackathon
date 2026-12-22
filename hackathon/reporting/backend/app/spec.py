"""The report spec: the one object that chat and the column picker both edit."""

from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .catalog import AREA_LEVELS, DATASETS, REPORT_MAP

MEASURE_KEYS = {c.key for _, columns in DATASETS.values() for c in columns if c.kind != "dimension"}


Name = Annotated[str, Field(max_length=200)]
Cycle = Annotated[int, Field(ge=1, le=255)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class AreaFilter(Strict):
    level: str
    names: list[Name] = Field(min_length=1, max_length=50)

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
    dataset: Literal["distribution", "child_list", "stock_facility", "stock_user", "stock_transactions"] = (
        "distribution"
    )
    title: Name = "Coverage report"
    columns: list[Name] = Field(min_length=1, max_length=60)
    cycles: list[Cycle] = Field(
        default=[], max_length=20
    )  # empty = latest cycle, or every cycle when "cycle" is a column
    area_filters: list[AreaFilter] = Field(default=[], max_length=10)
    measure_filters: list[MeasureFilter] = Field(default=[], max_length=20)
    last_days: int | None = Field(default=None, ge=1, le=366)
    date_from: date | None = None
    date_to: date | None = None
    sort: list[Sort] = Field(default=[], max_length=10)

    @model_validator(mode="after")
    def fits_the_dataset(self):
        if self.dataset not in DATASETS:
            raise ValueError(f"Unknown dataset: {self.dataset}")
        allowed = {c.key for c in DATASETS[self.dataset][1]}
        unknown = [c for c in self.columns if c not in allowed]
        if unknown:
            raise ValueError(f"Unknown columns for {self.dataset}: {', '.join(unknown)}")
        foreign = [f.key for f in self.measure_filters if f.key not in allowed]
        if foreign:
            raise ValueError(f"Cannot filter {self.dataset} on: {', '.join(foreign)}")
        source = REPORT_MAP.get(self.dataset)
        if source:
            if self.cycles and "cycle" not in source:
                raise ValueError("These records have no cycle. Choose dates instead.")
            for f in self.area_filters:
                if not source["columns"].get(f.level, {}).get("filter"):
                    raise ValueError(f"{self.dataset} cannot be filtered by {f.level.replace('_', ' ')}.")
        if self.dataset.startswith("stock_") and not source:  # the balances
            if self.cycles or self.last_days or self.date_from or self.date_to:
                raise ValueError("Stock in hand is only available for the whole campaign to date.")
            if any(f.level == "community" for f in self.area_filters):
                raise ValueError("Stock cannot be filtered by community.")
        self.columns = list(dict.fromkeys(self.columns))
        return self
