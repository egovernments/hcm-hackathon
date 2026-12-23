from __future__ import annotations

from typing import Any

import pytest

from app.domain.master_data import load_master_data
from app.services.calculation.formulas import FormulaError, evaluate, round_half_up, variables
from app.utils.numbers import to_number


# ---------- formulas
def test_formula_basics() -> None:
    assert evaluate("round(831 / 5)", {}) == 166
    assert evaluate("ceil(nets / per_bale)", {"nets": 1166, "per_bale": 50}) == 24
    assert round_half_up(415.5) == 416  # Excel-style, not banker's rounding
    assert variables("max(1, ceil(a / (b * c)))") == {"a", "b", "c"}


@pytest.mark.parametrize("expr", ["__import__('os')", "a.b", "[1, 2]", "open('x')", "'text'"])
def test_formula_rejects_unsafe(expr: str) -> None:
    with pytest.raises(FormulaError):
        evaluate(expr, {"a": 1})


def test_formula_missing_variable() -> None:
    with pytest.raises(FormulaError, match="missing"):
        evaluate("population / 2", {})


# ---------- formulas: lookup tables
def test_formula_lookup_function() -> None:
    vehicles = load_master_data("example_standard_figures").tables["vehicle"]
    expr = "ceil(bales / lookup('vehicle', transport_mode, 'bales_per_trip'))"
    env = {"bales": 24, "transport_mode": "tricycle"}
    assert evaluate(expr, env, {"lookup": lambda _, row, column: vehicles.value(row, column)}) == 2
    with pytest.raises(FormulaError, match="lookup"):
        evaluate(expr, env)  # lookup() not provided -> not callable


# ---------- numbers
@pytest.mark.parametrize(
    ("typed", "number"),
    [
        ("4,850", 4850),  # Appendix A.3
        ("1,145", 1145),
        ("12,500,000", 12500000),
        ("1,5", 1.5),
        ("0,250", 0.25),
        ("1 200", 1200),
        ("1\u202f200,5", 1200.5),
        ("1.250", 1.25),
        ("1.250.000", 1250000),
        ("1.234,5", 1234.5),
        ("1,234.5", 1234.5),
        ("-5", -5),
        (900.0, 900),
        ("about 900", None),
        ("90 0", None),
        ("nan", None),
        ("inf", None),
        (float("inf"), None),
        ("1_000", None),
        (True, None),
        (" ", None),
    ],
)
def test_numbers_as_people_type_them(typed: Any, number: float | None) -> None:
    assert to_number(typed) == number
