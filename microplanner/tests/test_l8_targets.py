"""Which number goes into which cell of HCM's file, and what is left out (Ch 13.3)."""

from __future__ import annotations

from typing import Any

import pytest

from app.adapters.file_readers import RawSheet
from app.adapters.hcm.target_sheet import NotATargetFileError, TargetSheet, find_target_sheet
from app.core.errors import InvalidInputError
from app.domain.profile import PlaceKind, load_profile
from app.services.export.hcm_targets import PlanVillage, TargetFill, choose_columns, fill_targets
from tests.hcm_file import CODE, HOUSEHOLDS, NETS, PEOPLE

LABELS = {"hh": "Households", "people": "People"}
KEYS = ["AREA", "VILLAGE", CODE, HOUSEHOLDS, PEOPLE, "ROW_ID"]


def _sheet(*rows: list[Any], keys: list[Any] = KEYS) -> TargetSheet:
    labels = ["Area", "Village", "Code", "Household target", "Target population"]
    return find_target_sheet([RawSheet(file_id="", sheet="B", rows=[keys, labels, *rows])])


def _fill(sheet: TargetSheet, *villages: PlanVillage) -> TargetFill:
    return fill_targets(sheet, list(villages), {HOUSEHOLDS: "hh", PEOPLE: "people"}, LABELS)


def _village(name: str, code: str | None, hh: Any, people: Any = 500) -> PlanVillage:
    return PlanVillage(name, code, {k: v for k, v in (("hh", hh), ("people", people)) if v is not None})


# ---------------------------------------------------------------- reading the sheet
def test_reads_the_target_sheet() -> None:
    sheet = _sheet(["Alpha", "Kalgoa", " V1 ", 10], [None] * 6, ["Alpha", None, "A", None, 5])
    assert [(c.letter, c.key, c.label) for c in sheet.columns] == [
        ("D", HOUSEHOLDS, "Household target"),
        ("E", PEOPLE, "Target population"),
    ]
    assert [(r.number, r.boundary_code, r.name, r.values) for r in sheet.rows] == [
        (3, "V1", "Kalgoa", {HOUSEHOLDS: 10}),
        (5, "A", "Alpha", {PEOPLE: 5}),
    ]


def test_a_label_can_be_missing() -> None:
    [only] = find_target_sheet([RawSheet(file_id="", sheet="B", rows=[[CODE, HOUSEHOLDS]])]).columns
    assert only.label == HOUSEHOLDS


@pytest.mark.parametrize("keys", [[CODE, "NAME"], [HOUSEHOLDS], [CODE, "HCM_ADMIN_CONSOLE_TARGETS"], []])
def test_other_files_are_refused(keys: list[Any]) -> None:
    with pytest.raises(NotATargetFileError, match="not the campaign file of HCM"):
        _sheet(keys=keys)


def test_two_target_sheets_are_refused() -> None:
    sheet = RawSheet(file_id="", sheet="B", rows=[KEYS])
    with pytest.raises(NotATargetFileError, match="has 2"):
        find_target_sheet([sheet, sheet])


def test_repeated_codes_and_columns_are_refused() -> None:
    with pytest.raises(NotATargetFileError, match="boundary code V1 is in the file twice"):
        _sheet(["Alpha", "Kalgoa", "V1"], ["Alpha", "Kalgoa", "V1"])
    with pytest.raises(NotATargetFileError, match="column HCM_ADMIN_CONSOLE_TARGET is in the file twice"):
        _sheet(keys=[CODE, HOUSEHOLDS, HOUSEHOLDS])


# ---------------------------------------------------------------- the columns
MEASURES = {"hh": "Households", "people": "People"}


def test_suggested_columns_and_the_choice_of_the_user() -> None:
    sheet = _sheet()
    suggested = {HOUSEHOLDS: "hh", PEOPLE: "people", NETS: "nets"}  # the file has no column for nets
    assert choose_columns(sheet, suggested, {}, MEASURES) == {HOUSEHOLDS: "hh", PEOPLE: "people"}
    assert choose_columns(sheet, suggested, {PEOPLE: None}, MEASURES) == {HOUSEHOLDS: "hh"}
    assert choose_columns(sheet, suggested, {PEOPLE: "hh"}, MEASURES) == {HOUSEHOLDS: "hh", PEOPLE: "hh"}
    assert choose_columns(sheet, {HOUSEHOLDS: "gone"}, {PEOPLE: "hh"}, MEASURES) == {PEOPLE: "hh"}


@pytest.mark.parametrize(
    ("chosen", "message"),
    [
        ({"secret": "hh"}, "not a target column"),
        ({PEOPLE: "secret"}, "not a number of a village"),
        ({}, "say which number"),
        ({PEOPLE: None}, "say which number"),
    ],
)
def test_wrong_columns(chosen: dict[str, str | None], message: str) -> None:
    with pytest.raises(InvalidInputError, match=message) as error:
        choose_columns(_sheet(), {}, chosen, MEASURES)
    assert "secret" not in str(error.value)


def test_the_template_suggests_numbers_that_a_village_has() -> None:
    profile = load_profile("llin_mass_campaign")
    of_villages = {m["code"] for m in profile.measures if m["level"] == PlaceKind.SETTLEMENT}
    assert set(profile.hcm_target_columns) == {HOUSEHOLDS, PEOPLE, NETS}
    assert set(profile.hcm_target_columns.values()) == of_villages


# ---------------------------------------------------------------- the numbers
def test_numbers_and_what_is_left_out() -> None:
    sheet = _sheet(["A", "Kalgoa", "V1", 10, 500], ["A", "Dembe", "V2"], ["A", "Far", "V9", 3])
    fill = _fill(
        sheet,
        _village("Kalgoa", "V1", 100),
        _village("Dembé", "V2", 50, 250),
        _village("New", None, 20),
        _village("Elsewhere", "V7", 5),
    )
    assert fill.cells == {(3, 4): 100, (3, 5): 500, (4, 4): 50, (4, 5): 250}
    assert [v.name for v in fill.without_code] == ["New"]
    assert [v.name for v in fill.not_in_file] == ["Elsewhere"]
    assert [r.name for r in fill.not_in_plan] == ["Far"]
    assert (fill.villages_in_plan, fill.villages_in_file, fill.villages_filled) == (4, 3, 2)
    hh, people = fill.columns
    assert (hh.plan_total, hh.written_total, hh.villages_written, hh.replaced) == (175, 150, 2, 1)
    assert (people.plan_total, people.written_total, people.replaced) == (1750, 750, 0)


def test_places_that_are_one_village_in_hcm_are_added() -> None:
    fill = _fill(_sheet(["A", "K", "V1"]), _village("Kalgoa A", "V1", 10), _village("Kalgoa B", "V1", 5))
    assert fill.cells == {(3, 4): 15, (3, 5): 1000}
    assert [[p.name for p in places] for places in fill.added_together] == [["Kalgoa A", "Kalgoa B"]]
    assert fill.villages_filled == 1


@pytest.mark.parametrize("value", [None, 0, -1, 0.5, 100_000_001])
def test_a_number_hcm_refuses_empties_the_cell(value: float | None) -> None:
    fill = _fill(_sheet(["A", "K", "V1", 10]), _village("Kalgoa", "V1", value))
    assert fill.cells == {(3, 4): None, (3, 5): 500}
    [refused] = fill.refused
    assert (refused.name, refused.column, refused.value) == ("Kalgoa", HOUSEHOLDS, value)
    assert (fill.columns[0].written_total, fill.columns[0].replaced) == (0, 1)


@pytest.mark.parametrize("value", [1, 100_000_000])
def test_the_limits_themselves_are_fine(value: int) -> None:
    fill = _fill(_sheet(["A", "K", "V1"]), _village("Kalgoa", "V1", value))
    assert (fill.cells[3, 4], fill.refused) == (value, [])


def test_a_file_of_another_area() -> None:
    with pytest.raises(InvalidInputError, match="another campaign or another area"):
        _fill(_sheet(["A", "K", "V1"]), _village("Kalgoa", "V2", 1))
