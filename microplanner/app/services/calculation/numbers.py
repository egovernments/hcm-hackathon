"""The numbers of a plan in memory: three slots, a winner, and the formulas (docs/database.md, Ch 8).

Pure: no database. The first build and every later change use the same code, so a number can't depend on
which of the two wrote it.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass
from dataclasses import field as dataclass_field
from datetime import datetime
from typing import Any

from app.adapters.db.models import Slot
from app.domain.profile import FormulaDef
from app.services.calculation.formulas import FormulaError, evaluate, variables

TEMPLATE_DEFAULT = "template_default"  # the file has no usable value
NO_CODE = "no_code"  # the file's text is not one of the codes, so it can't win
STALE_USER_VALUE = "stale_user_value"  # what the user replaced has changed since
SUM = "sum_"


@dataclass(slots=True)
class PlanValue:
    """One row of ``location_value``."""

    field: str
    unit: str | None = None
    file_value: Any = None
    computed_value: Any = None
    user_value: Any = None
    chosen: Slot | None = None
    source_row_id: str | None = None
    source_column: str | None = None
    filled_down_from: str | None = None
    formula: str | None = None
    flags: set[str] = dataclass_field(default_factory=set)
    user_reason: str | None = None
    updated_by: str | None = None  # set: a user decided which slot wins
    updated_at: datetime | None = None

    def slot(self, slot: Slot) -> Any:
        match slot:
            case Slot.FILE:
                return self.file_value
            case Slot.COMPUTED:
                return self.computed_value
            case Slot.USER:
                return self.user_value

    @property
    def final_value(self) -> Any:
        return None if self.chosen is None else self.slot(self.chosen)

    def set_file(
        self, value: Any, row_id: str | None, column: str | None, copied_from: str | None, *, has_code: bool
    ) -> None:
        before = self.file_value
        self.file_value = value
        self.source_row_id, self.source_column, self.filled_down_from = row_id, column, copied_from
        self._flag(NO_CODE, on=not has_code)
        if self.formula is None:  # else the computed value is what the user replaced
            self._note_change(before, value)
        self._settle()

    def set_computed(self, value: Any, formula: str | None) -> None:
        """``formula`` is empty for a default of the template."""
        before = self.computed_value
        self.computed_value = value
        self.formula = formula if value is not None else None
        self._flag(TEMPLATE_DEFAULT, on=formula is None and value is not None)
        self._note_change(before, value)
        self._settle()

    def set_user(self, value: Any, reason: str, by: str, at: datetime) -> None:
        self.user_value, self.user_reason = value, reason
        self.choose(Slot.USER, by, at)

    def choose(self, slot: Slot, by: str, at: datetime) -> None:
        self.chosen, self.updated_by, self.updated_at = slot, by, at
        self._flag(STALE_USER_VALUE, on=False)

    def choice(self) -> dict[str, Any]:
        """What the user decided about this number, for the history. :meth:`restore` brings it back."""
        return {
            "chosen": self.chosen,
            "user_value": self.user_value,
            "user_reason": self.user_reason,
            "updated_by": self.updated_by,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
            "is_stale": STALE_USER_VALUE in self.flags,
        }

    def restore(self, choice: Mapping[str, Any]) -> None:
        at = choice["updated_at"]
        self.chosen = Slot(choice["chosen"]) if choice["chosen"] else None
        self.user_value, self.user_reason = choice["user_value"], choice["user_reason"]
        self.updated_by, self.updated_at = choice["updated_by"], datetime.fromisoformat(at) if at else None
        self._flag(STALE_USER_VALUE, on=choice["is_stale"])
        self._settle()

    @property
    def is_empty(self) -> bool:
        return self.file_value is None and self.computed_value is None and self.user_value is None

    def _note_change(self, before: Any, after: Any) -> None:
        if self.chosen is Slot.USER and before != after:
            self._flag(STALE_USER_VALUE, on=True)

    def _settle(self) -> None:
        """Our formula wins over the file, unless the user decided. A slot without a value can't win."""
        if self.updated_by is not None:
            if self.final_value is not None:
                return
            self.updated_by = self.updated_at = None  # what they chose is gone
        if self.computed_value is not None:
            self.chosen = Slot.COMPUTED
        elif self.file_value is not None and NO_CODE not in self.flags:
            self.chosen = Slot.FILE
        else:
            self.chosen = None

    def _flag(self, flag: str, *, on: bool) -> None:
        # A new set, so a snapshot taken before keeps the old one.
        self.flags = self.flags | {flag} if on else self.flags - {flag}


Values = dict[str, PlanValue]  # of one place, by field


def new_value(values: Values, name: str, unit: str | None) -> PlanValue:
    """The value of this field; an empty one if the place does not have it yet."""
    return values.setdefault(name, PlanValue(name, unit))


def clear_calculated(values: Values, formulas: Iterable[FormulaDef]) -> None:
    """A site without villages: ``max(1, ...)`` would still give it a team. What a user set stays."""
    for formula in formulas:
        if value := values.get(formula.output):
            value.set_computed(None, None)
            if value.final_value is None:
                del values[formula.output]


def sums_for(formulas: Iterable[FormulaDef], villages: Iterable[Values]) -> dict[str, float]:
    """``sum_population``... over the villages a site serves."""
    wanted = {v.removeprefix(SUM) for f in formulas for v in variables(f.expression) if v.startswith(SUM)}
    totals: dict[str, float] = {SUM + name: 0 for name in wanted}
    for values in villages:
        for name in wanted & values.keys():
            final = values[name].final_value
            if isinstance(final, int | float):
                totals[SUM + name] += final
    return totals


def calculate(
    values: Values,
    formulas: Iterable[FormulaDef],
    rates: Mapping[str, float],
    unit_of: Callable[[str], str | None],
    sums: Mapping[str, float] | None = None,
) -> None:
    """Run the formulas of one place, in the template's order. Each one reads the winners before it.

    A formula that can't be calculated leaves its slot empty; the checks of the plan report that.
    """
    known: dict[str, Any] = {**rates, **(sums or {})}
    known |= {name: v.final_value for name, v in values.items() if v.final_value is not None}

    def lookup(table: str, key: Any, column: str) -> float:
        rate = f"{table}.{key}.{column}"
        if rate not in rates:
            raise FormulaError(f"no rate {rate!r}")
        return rates[rate]

    for formula in formulas:
        known.pop(formula.output, None)  # a number never depends on its own old value
        try:
            result = evaluate(formula.expression, known, {"lookup": lookup})
        except FormulaError:
            result = None
        value = new_value(values, formula.output, unit_of(formula.output))
        value.set_computed(result, formula.expression)
        if value.final_value is None:
            del values[formula.output]
        else:
            known[formula.output] = value.final_value


def formulas_after(formulas: Sequence[FormulaDef], changed: str) -> list[FormulaDef]:
    """The formulas whose result depends on ``changed``, directly or through another one, in their order."""
    touched, found = {changed}, []
    for formula in formulas:
        if touched & variables(formula.expression):
            found.append(formula)
            touched.add(formula.output)
    return found
