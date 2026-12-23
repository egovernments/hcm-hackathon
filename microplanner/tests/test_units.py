from __future__ import annotations

from typing import Any

import pytest

from app.domain import commands
from app.domain.models import FieldValue, ValueChoice
from app.domain.profile import load_profile
from app.pipeline.state import merge_issues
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
    profile = load_profile("llin_mass_campaign")
    expr = "ceil(bales / lookup('vehicle', transport_mode, 'bales_per_trip'))"
    env = {"bales": 24, "transport_mode": "tricycle"}
    assert evaluate(expr, env, {"lookup": profile.lookup}) == 2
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


# ---------- commands
def test_set_override_keeps_history() -> None:
    fvs = {"s1": {"population": FieldValue(submitted=100).model_dump(mode="json")}}
    new, event = commands.set_override(fvs, "s1", "population", 120, reason="field visit")
    fv = FieldValue.model_validate(new["s1"]["population"])
    assert (fv.submitted, fv.override, fv.chosen, fv.effective) == (100, 120, ValueChoice.OVERRIDE, 120)
    assert event.before == 100 and event.after == 120
    assert fvs["s1"]["population"]["override"] is None  # input not mutated


def test_dry_run_changes_nothing() -> None:
    fvs = {"s1": {"population": FieldValue(submitted=100).model_dump(mode="json")}}
    same, _ = commands.set_override(fvs, "s1", "population", 1, reason="x", dry_run=True)
    assert same is fvs


# ---------- reducer
def test_merge_issues_upserts_and_dedupes() -> None:
    a = {"issue_id": "I1", "dedupe_key": "k", "status": "open"}
    merged = merge_issues([a], [{**a, "status": "accepted"}, {"issue_id": "I2", "dedupe_key": "k"}])
    assert merged == [{**a, "status": "accepted"}]
