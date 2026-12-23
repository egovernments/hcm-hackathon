"""Moment B: raw rows -> kept or skipped, with clean values (docs/database.md, Ch 3.4 and Appendix A)."""

from __future__ import annotations

from typing import Any

import pytest

from app.adapters.db.models import SkipReason
from app.adapters.file_readers import ReadLimits, read_bytes
from app.core.config import Settings
from app.domain.profile import load_profile
from app.services.mapping.clean_rows import CleanRow, clean_rows
from app.services.mapping.matching import GridRow
from tests.conftest import FIXTURES

PROFILE = load_profile("llin_mass_campaign")
FIELDS = {
    "A": "health_area",
    "B": "site",
    "C": "settlement",
    "D": "population",
    "E": "residence_type",
    "F": "distance_to_site_km",
    "G": "transport_mode",
}
CODES = {"motor bike": "motorbike", "motorbike": "motorbike", "urban": "urban", "rural": "rural"}


def _clean(rows: list[GridRow], header_row: int = 1) -> list[CleanRow]:
    return clean_rows(rows, header_row, FIELDS, PROFILE, lambda _field, raw: CODES.get(raw))


def _sheet(*rows: dict[str, Any]) -> list[CleanRow]:
    """Rows below a header row, as column letter -> value."""
    header = {"A": "Health Area", "B": "Site Name", "C": "Village", "D": "Population", "F": "Distance"}
    return _clean([GridRow(n, cells) for n, cells in enumerate([header, *rows], start=1)])[1:]


# ---------------------------------------------------------------- the story, Ch 3.4
def test_story_sheet_keeps_six_rows_and_explains_the_other_five() -> None:
    limits = ReadLimits.from_settings(Settings(_env_file=None))
    name = "messy_microplan.csv"
    [sheet] = read_bytes("F1", name, (FIXTURES / name).read_bytes(), limits)
    grid = [GridRow(r + 1, sheet.cells_by_letter(r)) for r in range(len(sheet.rows))]
    rows = _clean(grid, header_row=3)
    assert {r.number: r.skip_reason for r in rows if not r.kept} == {
        1: SkipReason.ABOVE_HEADER,
        2: SkipReason.ABOVE_HEADER,
        3: SkipReason.HEADER,
        7: SkipReason.SUBTOTAL,
        11: SkipReason.EMPTY,
    }
    by_number = {r.number: r for r in rows}
    assert [by_number[n].values["settlement"] for n in (4, 5, 6, 8, 9, 10)] == [
        "Kalgoa 1",
        "Kalgoa 2",
        "Dembe",
        "Mouroum",
        "Tikem Nord",
        "New Settlement",
    ]
    assert by_number[5].values == {
        "health_area": "HA Alpha",
        "site": "Site Alpha 1",
        "settlement": "Kalgoa 2",
        "population": 831,
        "residence_type": "urban",
        "distance_to_site_km": 2,
        "transport_mode": "motorbike",
    }
    assert by_number[5].filled_down == {
        "health_area": "A4",
        "site": "B4",
        "residence_type": "E4",
        "transport_mode": "G4",
    }
    assert by_number[4].filled_down == {}
    assert by_number[10].filled_down["transport_mode"] == "G8"


# ---------------------------------------------------------------- fill-down
def test_a_new_health_area_or_site_ends_the_copying_below_it() -> None:
    alpha = {"A": "HA Alpha", "B": "Site 1", "C": "V1", "D": 1, "E": "Urban", "G": "Motorbike"}
    new_area, below, new_site = _sheet(
        alpha,
        {"A": "HA Beta", "C": "V2", "D": 2},
        {"C": "V3", "D": 3},
        {"B": "Site 9", "C": "V4", "D": 4},
    )[1:]
    assert new_area.values == {"health_area": "HA Beta", "settlement": "V2", "population": 2}
    assert below.filled_down == {"health_area": "A3"}
    assert new_site.values["health_area"] == "HA Beta" and "transport_mode" not in new_site.values


def test_repeating_the_same_group_does_not_end_the_copying() -> None:
    first = {"A": "HA Alpha", "B": "Site 1", "C": "V1", "D": 1, "G": "Motorbike"}
    assert _sheet(first, {"A": "HA  alpha", "C": "V2", "D": 2})[1].values["transport_mode"] == "motorbike"


def test_a_group_name_on_its_own_row_is_copied() -> None:
    heading, village = _sheet({"A": "HA Alpha"}, {"C": "V1", "D": 1})
    assert heading.skip_reason is SkipReason.NO_SETTLEMENT_OR_POPULATION
    assert (village.values["health_area"], village.filled_down) == ("HA Alpha", {"health_area": "A2"})


# ---------------------------------------------------------------- rows that are not villages
@pytest.mark.parametrize("label", ["Total Site Alpha 1", "PHC TOTAL", "Sub-total", "Totals", "Grand total"])
def test_total_rows_are_skipped(label: str) -> None:
    assert _sheet({"C": label, "D": 10})[0].skip_reason is SkipReason.SUBTOTAL


def test_a_village_whose_name_contains_total_is_kept() -> None:
    assert _sheet({"C": "Totalpur", "D": 10})[0].kept


def test_a_repeated_header_is_a_header() -> None:
    assert _sheet({"C": "Village", "D": "Population"})[0].skip_reason is SkipReason.HEADER


def test_a_note_is_not_called_empty() -> None:
    assert _sheet({"H": "checked by phone"})[0].skip_reason is SkipReason.NO_SETTLEMENT_OR_POPULATION


# ---------------------------------------------------------------- values
def test_unreadable_numbers_name_their_cell() -> None:
    no_population, no_distance, note = _sheet(
        {"C": "V1", "D": "about 900"}, {"C": "V2", "D": "1 200", "F": "far"}, {"D": "see page 2"}
    )
    assert not no_population.kept and no_population.unreadable == {"population": "D2"}
    assert no_distance.values == {"settlement": "V2", "population": 1200}
    assert no_distance.unreadable == {"distance_to_site_km": "F3"}
    assert note.unreadable == {}  # not a village row, so nothing is missing


def test_a_value_without_a_code_keeps_what_was_typed() -> None:
    row = _sheet({"C": 7.0, "D": 10, "G": " Bicycle "})[0]
    assert row.values == {"settlement": "7", "population": 10, "transport_mode": "Bicycle"}
    assert row.categories == {"transport_mode": "bicycle"}


# ---------------------------------------------------------------- what stands in the row of the total
def _vehicles(*rows: dict[str, Any]) -> list[Any]:
    return [r.values.get("transport_mode") for r in _sheet(*rows) if r.kept]


V1 = {"A": "HA 1", "B": "Site 1", "C": "V1", "D": 10}
V2 = {"C": "V2", "D": 20}


@pytest.mark.parametrize("total", [{"B": "Total Site 1"}, {"C": "TOTAL"}, {"B": "Site 1 total:"}])
def test_the_vehicle_of_a_site_can_stand_in_its_total(total: dict[str, Any]) -> None:
    rows = _sheet(V1, V2, total | {"D": 30, "G": "Motor bike"})
    assert [r.values.get("transport_mode") for r in rows] == ["motorbike", "motorbike", None]
    assert rows[0].filled_down["transport_mode"] == "G4" and rows[2].skip_reason is SkipReason.SUBTOTAL
    assert rows[1].categories["transport_mode"] == "motor bike"


def test_what_a_village_row_says_itself_stays() -> None:
    assert _vehicles(V1 | {"G": "urban"}, {"B": "Total Site 1", "G": "motorbike"}) == ["urban"]


def test_a_total_is_only_about_the_rows_above_it() -> None:
    other = {"B": "Site 2", "C": "V3", "D": 5}
    first, second = {"B": "Total Site 1", "G": "motorbike"}, {"B": "Total Site 2"}
    assert _vehicles(V1, first, other, second) == ["motorbike", None]


@pytest.mark.parametrize("label", ["Total HA 1", "Total Site 9", "Grand total"])
def test_the_total_of_something_else_says_nothing_about_a_site(label: str) -> None:
    assert _vehicles(V1, V2, {"B": label, "G": "motorbike"}) == [None, None]


def test_a_total_of_two_sites_belongs_to_none() -> None:
    assert _vehicles(V1, V2 | {"B": "Site 2"}, {"B": "Total", "G": "motorbike"}) == [None, None]


# ---------------------------------------------------------------- villages nobody has counted
def test_a_village_without_people_is_named_and_a_note_is_not() -> None:
    rows = _sheet(V1, {"C": "V2", "F": 3}, {"C": "Villages of the north"}, {"C": "V4", "D": "#ERROR!"})
    assert [r.uncounted for r in rows] == [None, "V2", None, "V4"]
