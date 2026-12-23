from __future__ import annotations

from typing import Any

import pytest

from app.adapters.file_readers import RawSheet, read_file
from app.adapters.llm.fake import FakeLLM
from app.domain import commands
from app.domain.models import FieldValue, ValueChoice
from app.domain.profile import load_profile
from app.pipeline.state import merge_issues
from app.services.calculation.formulas import FormulaError, evaluate, round_half_up, variables
from app.services.ingestion.column_mapping import map_sheet
from app.utils.numbers import to_number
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


# ---------- formulas: lookup tables
def test_formula_lookup_function() -> None:
    profile = load_profile("llin_mass_campaign")
    expr = "ceil(bales / lookup('vehicle', transport_mode, 'bales_per_trip'))"
    env = {"bales": 24, "transport_mode": "tricycle"}
    assert evaluate(expr, env, {"lookup": profile.lookup}) == 2
    with pytest.raises(FormulaError, match="lookup"):
        evaluate(expr, env)  # lookup() not provided -> not callable


# ---------- mapping (code only: AI unavailable)
PROFILE = "llin_mass_campaign"


def _sheet() -> RawSheet:
    return read_file("F1", FIXTURES / "messy_microplan.csv")[0]


def test_mapping_without_ai_finds_header_values_and_pii() -> None:
    m = map_sheet(_sheet(), load_profile(PROFILE), auto_accept=90)
    assert m is not None and m.header_row == 2 and not m.missing_required
    fields = {c.header: c.field for c in m.columns}
    assert fields["Health Area"] == "health_area"
    assert fields["Village"] == "settlement"
    assert fields["Site Name"] == "site"
    assert fields["Contact Person"] == "pii"
    assert {v.raw: v.code for v in m.value_maps["transport_mode"]} == {
        "Motorbike": "motorbike",
        "Motor bike": "motorbike",  # fuzzy, still confident
    }
    assert not m.needs_confirmation  # code alone is confident about everything in this file


# ---------- mapping (AI first)
def _fake_ai(column_answers: dict[str, str], value_answers: dict[tuple[str, str], str]) -> FakeLLM:
    llm = FakeLLM()
    llm.register(
        "_AIColumns",
        lambda _p: {
            "columns": [
                {"header": h, "field": f, "confidence": 0.9, "reason": "test"}
                for h, f in column_answers.items()
            ]
        },
    )
    llm.register(
        "_AIValues",
        lambda _p: {
            "values": [
                {"field": f, "raw": r, "code": c, "confidence": 0.9} for (f, r), c in value_answers.items()
            ]
        },
    )
    return llm


AI_COLUMNS = {
    "Health Area": "health_area",
    "Site Name": "site",
    "Village": "settlement",
    "Population": "population",
    "Residence Type": "residence_type",
    "Distance (km)": "distance_to_site_km",
    "Transport": "transport_mode",
    "Contact Person": "pii",
}
AI_VALUES = {
    ("transport_mode", "Motorbike"): "motorbike",
    ("transport_mode", "Motor bike"): "motorbike",
    ("residence_type", "Urban"): "urban",
    ("residence_type", "Rural"): "rural",
}


def test_ai_and_code_agree_so_nothing_to_confirm() -> None:
    m = map_sheet(_sheet(), load_profile(PROFILE), auto_accept=90, llm=_fake_ai(AI_COLUMNS, AI_VALUES))
    assert m is not None
    assert {c.method for c in m.columns} == {"llm+rule"}
    assert not m.needs_confirmation


def test_ai_disagreement_goes_to_human() -> None:
    columns = {**AI_COLUMNS, "Distance (km)": "unmapped", "Village": "site", "Site Name": "settlement"}
    m = map_sheet(_sheet(), load_profile(PROFILE), auto_accept=90, llm=_fake_ai(columns, AI_VALUES))
    assert m is not None and m.needs_confirmation
    village = next(c for c in m.columns if c.header == "Village")
    assert (village.field, village.rule_field, village.confirmed) == ("site", "settlement", False)
    distance = next(c for c in m.columns if c.header == "Distance (km)")
    assert distance.field == "distance_to_site_km" and not distance.confirmed  # code was sure, AI was not


def test_ai_cannot_invent_fields_or_codes() -> None:
    columns = {**AI_COLUMNS, "Population": "total_people"}  # not a profile field
    values = {**AI_VALUES, ("transport_mode", "Motorbike"): "helicopter"}  # not an allowed code
    m = map_sheet(_sheet(), load_profile(PROFILE), auto_accept=90, llm=_fake_ai(columns, values))
    assert m is not None
    population = next(c for c in m.columns if c.header == "Population")
    assert population.field == "population" and not population.confirmed  # AI answer dropped -> code's
    moto = m.value_code("transport_mode", "Motorbike")
    assert moto is not None and moto.code == "motorbike" and not moto.confirmed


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
