from __future__ import annotations

import pytest

from microplanner.domain import commands
from microplanner.domain.models import FieldValue, ValueChoice
from microplanner.domain.profile import load_profile
from microplanner.engine.formulas import FormulaError, evaluate, round_half_up, variables
from microplanner.graph.state import merge_issues
from microplanner.ingest.mapping import map_sheet
from microplanner.ingest.reader import read_file
from tests.conftest import FIXTURES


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


# ---------- mapping
def test_mapping_finds_header_and_drops_pii() -> None:
    sheet = read_file("F1", FIXTURES / "messy_microplan.csv")[0]
    m = map_sheet(sheet, load_profile("llin_mass_campaign"), auto_accept=90)
    assert m is not None and m.header_row == 2 and not m.missing_required
    fields = {c.header: c.field for c in m.columns}
    assert fields["Aire de santé"] == "health_area"
    assert fields["Village/Quartier"] == "settlement"
    assert fields["Nom du site"] == "site"
    assert fields["Nom du responsable"] == "pii"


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
