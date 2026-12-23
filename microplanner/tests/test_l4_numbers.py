"""The calculation of L4 without a database: slots, winners, formulas, fields and rates (Ch 8 and 9)."""

from __future__ import annotations

import math
from datetime import UTC, datetime
from typing import Any

import pytest

from app.adapters.db.models import LocationLevel, PlanAssumption, RateSource, Slot
from app.core.errors import InvalidInputError
from app.domain.master_data import load_master_data
from app.domain.profile import FormulaDef, load_profile
from app.services.calculation.formulas import FormulaError, evaluate, lookups_used
from app.services.calculation.numbers import PlanValue, calculate, sums_for
from app.services.planning.fields import LARGEST, PlanFields
from app.services.planning.rates import RateBook, missing_figures, template_rates
from app.services.suggestions.vehicles import VehicleOption, better_vehicle

FIELDS = PlanFields(load_profile("llin_mass_campaign"))
FIGURES = load_master_data("example_standard_figures")
VILLAGE, SITE = LocationLevel.SETTLEMENT, LocationLevel.SITE
RATES = {r["key"]: float(r["value"]) for r in template_rates(FIELDS.profile, FIGURES)}
NOW = datetime(2026, 12, 23, tzinfo=UTC)


def _from_file(value: Any, *, has_code: bool = True) -> PlanValue:
    number = PlanValue("x")
    number.set_file(value, "row_1", "D", None, has_code=has_code)
    return number


def test_the_formula_wins_over_the_file_and_both_stay() -> None:
    number = _from_file(170)
    assert (number.chosen, number.final_value) == (Slot.FILE, 170)
    number.set_computed(180, "round(population / 5)")
    assert (number.chosen, number.final_value, number.file_value) == (Slot.COMPUTED, 180, 170)


def test_the_user_wins_over_both_until_they_choose_again() -> None:
    number = _from_file(170)
    number.set_user(200, "counted", "u1", NOW)
    number.set_computed(180, "f")
    assert (number.final_value, number.flags) == (200, {"stale_user_value"})
    number.choose(Slot.FILE, "u1", NOW)
    assert number.final_value == 170 and not number.flags
    number.set_computed(190, "f")  # they decided for the file, so a new result changes nothing
    assert (number.final_value, number.user_value) == (170, 200)


def test_a_choice_without_a_value_falls_back_to_the_rule() -> None:
    number = _from_file(170)
    number.set_computed(180, "f")
    number.choose(Slot.FILE, "u1", NOW)
    number.set_file(None, None, None, None, has_code=True)  # the new file does not have it
    assert (number.final_value, number.chosen, number.updated_by) == (180, Slot.COMPUTED, None)


def test_a_file_text_without_code_never_wins() -> None:
    assert _from_file("Jet", has_code=False).final_value is None
    number = _from_file("Jet", has_code=False)
    number.set_computed("motorbike", None)
    assert (number.final_value, number.flags) == ("motorbike", {"no_code", "template_default"})


def test_formulas_of_a_village_and_its_site() -> None:
    villages = []
    for people in (900, 831, 600):
        values = {"population": _from_file(people), "residence_type": _from_file("rural_dense")}
        calculate(values, FIELDS.formulas(VILLAGE), RATES, FIELDS.unit)
        villages.append(values)
    assert [v["households"].final_value for v in villages] == [180, 166, 120]
    assert (villages[0]["nets"].unit, villages[0]["nets"].formula) == (
        "nets",
        "round(population / people_per_net)",
    )

    assert [v["team_days"].final_value for v in villages] == [2.57, 2.37, 1.71]  # 70 a day, rural dense

    site = {
        "transport_mode": _from_file("motorbike"),
        "access": _from_file("dirt_road"),
        "depot_distance_km": _from_file(10),
    }
    sums = sums_for(FIELDS.formulas(SITE), villages)
    calculate(site, FIELDS.formulas(SITE), RATES, FIELDS.unit, sums)
    for fact in ("transport_mode", "access", "depot_distance_km"):
        del site[fact]
    assert {name: v.final_value for name, v in site.items()} == {
        "population": 2331, "households": 466, "nets": 1166, "team_days": 6.65, "bales": 24,
        "teams": 1, "agents": 2, "days": 7, "trips": 12,
        "transport_cost": 46800,      # 12 trips x 2 x 10 km x 150 a km x 1.3 on a dirt road
        "staff_cost": 126000,         # 2 agents x 7 days x 5,000 + 1 supervisor x 7 days x 8,000
        "commodity_cost": 1457500,    # 1,166 nets x 1,250
        "total_cost": 1630300,
    }  # fmt: skip


def test_the_area_type_decides_how_much_work_a_village_is() -> None:
    def team_days(area: str) -> float:
        values = {"population": _from_file(900), "residence_type": _from_file(area)}
        calculate(values, FIELDS.formulas(VILLAGE), RATES, FIELDS.unit)
        return float(values["team_days"].final_value)

    # 180 households: 90 a day in a town, 40 where houses are far apart
    assert [team_days(a) for a in ("urban", "rural_dense", "rural_sparse")] == [2, 2.57, 4.5]


def test_a_sum_of_team_days_is_not_rounded_up_by_a_float() -> None:
    site = {"transport_mode": _from_file("motorbike")}
    teams = [f for f in FIELDS.formulas(SITE) if f.output in ("team_days", "teams", "days")]
    calculate(site, teams, RATES, FIELDS.unit, {"sum_team_days": 1.1 + 2.2 + 4.7})  # 8.000000000000002
    assert site["teams"].final_value == 1


def test_a_formula_without_its_input_leaves_no_number() -> None:
    formulas = [
        FormulaDef(output="trips", level="delivery_point", expression="bales / 2"),
        FormulaDef(output="fuel", level="delivery_point", expression="trips * 3"),
    ]
    old = PlanValue("trips")
    old.set_computed(12, "bales / 2")
    values = {"trips": old}
    calculate(values, formulas, {}, FIELDS.unit)
    assert values == {}  # and not the old 12, nor a fuel made from it


def test_an_unknown_vehicle_has_no_trips() -> None:
    values = {"transport_mode": _from_file("jet"), "bales": _from_file(10)}
    trips = [f for f in FIELDS.formulas(SITE) if f.output == "trips"]
    calculate(values, trips, RATES, FIELDS.unit)
    assert "trips" not in values


def test_numbers_that_are_too_large_are_an_error() -> None:
    for expression in ("ceil(1e308 * 10)", "1e308 * 10"):
        with pytest.raises(FormulaError):
            evaluate(expression, {})


def test_lookups_used() -> None:
    assert lookups_used("ceil(a / lookup('vehicle', mode, 'bales_per_trip'))") == {
        ("vehicle", "bales_per_trip")
    }
    assert lookups_used("a + b") == set()
    with pytest.raises(FormulaError, match="lookup needs"):
        lookups_used("lookup(table, mode, 'x')")


# ---------------------------------------------------------------- fields
def test_each_field_belongs_to_one_level() -> None:
    assert "population" in FIELDS.from_file(VILLAGE) and "population" not in FIELDS.from_file(SITE)
    assert {"transport_mode", "access", "depot_distance_km", "facility_type"} == set(FIELDS.from_file(SITE))
    known = FIELDS.from_file(VILLAGE).keys() | FIELDS.from_file(SITE).keys()
    assert not known & {"health_area", "site", "settlement", "lat", "lon", "personal_data"}


@pytest.mark.parametrize(
    ("level", "field", "value", "saved"),
    [
        (VILLAGE, "population", 1040, 1040),
        (VILLAGE, "population", 1040.0, 1040),
        (VILLAGE, "population", 0, 0),
        (VILLAGE, "distance_to_site_km", 2.5, 2.5),
        (VILLAGE, "terrain", " hilly ", "hilly"),
        (SITE, "transport_mode", "tricycle", "tricycle"),
        (SITE, "teams", 2, 2),
    ],
)
def test_values_a_user_can_type(level: LocationLevel, field: str, value: Any, saved: Any) -> None:
    assert FIELDS.check_value(level, field, value) == saved


@pytest.mark.parametrize(
    ("level", "field", "value", "message"),
    [
        (VILLAGE, "population", -1, "between"),
        (VILLAGE, "population", LARGEST + 1, "between"),
        (VILLAGE, "population", 10**400, "between"),
        (VILLAGE, "population", float("nan"), "between"),
        (VILLAGE, "population", float("inf"), "between"),
        (VILLAGE, "population", 1.04, "whole number"),
        (VILLAGE, "population", "1040", "must be a number"),
        (VILLAGE, "population", True, "must be a number"),
        (VILLAGE, "terrain", "swamp", "must be one of"),
        (VILLAGE, "terrain", 5, "must be a text"),
        (VILLAGE, "transport_mode", "tricycle", "has no"),
        (VILLAGE, "lat", 1, "has no"),
        (SITE, "settlement", "x", "has no"),
        (LocationLevel.DISTRICT, "population", 5, "has no"),
    ],
)
def test_values_a_user_cannot_type(level: LocationLevel, field: str, value: Any, message: str) -> None:
    with pytest.raises(InvalidInputError, match=message):
        FIELDS.check_value(level, field, value)


# ---------------------------------------------------------------- rates
def test_the_template_and_the_master_data_give_the_rates() -> None:
    rates = {r["key"]: r for r in template_rates(FIELDS.profile, FIGURES)}
    # 5 of the template, 4 of the master data, and the cells formulas read: 6 area types, 6 vehicles twice,
    # 4 kinds of road
    assert len(rates) == 5 + 4 + 6 + 6 * 2 + 4
    assert rates["vehicle.tricycle.bales_per_trip"] == {
        "key": "vehicle.tricycle.bales_per_trip",
        "value": 22,
        "unit": "bales",
        "category": "logistics",
        "note": None,
        "source": RateSource.MASTER_DATA,
    }
    assert not [k for k in rates if "fuel" in k or "cost_per_day" in k]  # no formula reads them
    assert (rates["people_per_net"]["category"], rates["people_per_net"]["source"]) == (
        "commodities",
        RateSource.TEMPLATE,
    )
    assert rates["area_norm.rural_sparse.households_per_team_day"]["value"] == 40


def test_the_master_data_wins_over_the_template() -> None:
    figures = FIGURES.model_copy(deep=True)
    figures.rates.append(figures.rates[0].model_copy(update={"key": "people_per_net", "value": 1.8}))
    rates = {r["key"]: r for r in template_rates(FIELDS.profile, figures)}
    assert (rates["people_per_net"]["value"], rates["people_per_net"]["source"]) == (
        1.8,
        RateSource.MASTER_DATA,
    )


def test_without_master_data_the_new_figures_are_missing() -> None:
    assert missing_figures(FIELDS.profile, FIGURES) == []
    assert missing_figures(FIELDS.profile, None) == [
        "agent_day_cost", "net_cost", "supervisor_day_cost", "table area_norm", "table road", "table vehicle",
        "teams_per_supervisor",
    ]  # fmt: skip


def test_templates_before_version_4_have_no_rate_groups() -> None:
    old = FIELDS.profile.model_copy(deep=True)
    for rate in old.assumptions:
        del rate["category"]
    rates = template_rates(old)
    assert len(rates) == 5 and {r["category"] for r in rates} == {"other"}


def test_a_health_area_can_have_its_own_rate() -> None:
    rows = [
        PlanAssumption(key="a", value=5.0),
        PlanAssumption(key="b", value=2.0),
        PlanAssumption(key="a", value=6.0, location_id="beta"),
    ]
    book = RateBook(rows)
    assert book.at("alpha") == {"a": 5.0, "b": 2.0} == book.at(None)
    assert book.at("beta") == {"a": 6.0, "b": 2.0}


# ---------------------------------------------------------------- the vehicle suggestion
@pytest.mark.parametrize(
    ("bales", "mode", "trips", "expected"),
    [
        (24, "motorbike", 12, ("tricycle", 2)),  # the first of two equally good ones
        (12, "motorbike", 6, ("tricycle", 1)),  # saves exactly 5
        (10, "motorbike", 5, None),  # saves 4
        (240, "tricycle", 11, None),  # the pickup carries as much
        (0, "motorbike", 0, None),
    ],
)
def test_better_vehicle(bales: float, mode: str, trips: float, expected: tuple[str, int] | None) -> None:
    """Without costs (a template before L9): the fewest trips, as before."""
    capacities = {"tricycle": 22.0, "pickup": 22.0, "cart": None}
    options = [
        VehicleOption(v, math.ceil(bales / c) if c else None, None, True, None, v == mode)
        for v, c in capacities.items()
    ]
    best = better_vehicle(options, trips, None, min_trips_saved=5, min_cost_saved=10_000)
    assert (best and (best.vehicle, best.trips)) == expected
