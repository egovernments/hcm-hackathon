"""Which numbers each level of the plan has, according to the template (docs/database.md, Ch 8)."""

from __future__ import annotations

from functools import cached_property
from typing import Any

from app.adapters.db.models import LocationLevel
from app.core.errors import InvalidInputError
from app.domain.profile import ColumnDef, FormulaDef, PlaceKind, Profile
from app.services.calculation.numbers import SUM

# The template's word for a level -> ours. A column without a level is a value of the village.
_LEVELS = {
    None: LocationLevel.SETTLEMENT,
    PlaceKind.SETTLEMENT.value: LocationLevel.SETTLEMENT,
    PlaceKind.DELIVERY_POINT.value: LocationLevel.SITE,
}
LEVELS_WITH_NUMBERS = (LocationLevel.SETTLEMENT, LocationLevel.SITE)  # in the order they are calculated
NAME_FIELDS = {"health_area", "site", "settlement"}  # these make the tree (Ch 7)
POINT_FIELDS = ("lat", "lon")  # these become location.point
LARGEST = 10**12


class PlanFields:
    def __init__(self, profile: Profile) -> None:
        self.profile = profile
        self._from_file: dict[LocationLevel, dict[str, ColumnDef]] = {x: {} for x in LEVELS_WITH_NUMBERS}
        self._formulas: dict[LocationLevel, list[FormulaDef]] = {x: [] for x in LEVELS_WITH_NUMBERS}
        for key, column in profile.columns.items():
            if key not in NAME_FIELDS and key not in POINT_FIELDS and column.type != "drop":
                self._from_file[_LEVELS[column.level]][key] = column
        for formula in profile.formulas:
            self._formulas[_LEVELS[formula.level.value]].append(formula)

    def from_file(self, level: LocationLevel) -> dict[str, ColumnDef]:
        return self._from_file.get(level, {})

    def formulas(self, level: LocationLevel) -> list[FormulaDef]:
        return self._formulas.get(level, [])

    def sums_of_site(self) -> dict[str, str]:
        """Numbers of a site that are only a sum over its villages: {of the site: of the village}."""
        formulas = {f.output: f.expression.strip() for f in self.formulas(LocationLevel.SITE)}
        return {o: e.removeprefix(SUM) for o, e in formulas.items() if e.startswith(SUM) and e.isidentifier()}

    @cached_property
    def _units(self) -> dict[str, str]:
        measured = {m["field"]: m["unit"] for m in self.profile.measures if m.get("unit")}
        return measured | {key: c.unit for key, c in self.profile.columns.items() if c.unit}

    @cached_property
    def _countable(self) -> set[str]:
        return {u["code"] for u in self.profile.dictionary.get("units", [])}

    def unit(self, field: str) -> str | None:
        return self._units.get(field)

    def is_counted(self, field: str) -> bool:
        """People and nets are whole numbers, kilometres are not."""
        return self.unit(field) in self._countable

    def check_field(self, level: LocationLevel, field: str) -> None:
        if field not in self.from_file(level) and field not in {f.output for f in self.formulas(level)}:
            raise InvalidInputError(f"a {level.value} has no {field!r}")

    def check_value(self, level: LocationLevel, field: str, value: Any) -> Any:
        """A value a user typed. Raises if it can't be right."""
        self.check_field(level, field)
        column = self.from_file(level).get(field)
        if column is not None and column.type != "number":
            return self._check_text(field, column, value)
        if isinstance(value, bool) or not isinstance(value, int | float):
            raise InvalidInputError(f"{field} must be a number")
        if not 0 <= value <= LARGEST:  # also refuses NaN
            raise InvalidInputError(f"{field} must be between 0 and {LARGEST}")
        if float(value).is_integer():
            return int(value)
        if self.is_counted(field):
            raise InvalidInputError(f"{field} must be a whole number")  # also catches "1.040" for 1,040
        return value

    @staticmethod
    def _check_text(field: str, column: ColumnDef, value: Any) -> str:
        text = " ".join(value.split()) if isinstance(value, str) else ""
        if not text:
            raise InvalidInputError(f"{field} must be a text")
        if column.type == "enum" and text not in column.values:
            raise InvalidInputError(f"{field} must be one of: {', '.join(column.values)}")
        return text
