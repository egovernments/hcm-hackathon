"""Reading the households of the last campaign: four columns, and nothing about who they are (Ch 10.5)."""

from __future__ import annotations

import pytest

from app.adapters.file_readers import ReadLimits
from app.core.errors import InvalidInputError
from app.services.outside_data.households import Household, Households, read_households

LIMITS = ReadLimits(max_unzipped_bytes=10**6, max_sheets=1, max_rows=20, max_columns=20)
CODES = {"V1", "V2"}


def read(text: str, name: str = "households.csv") -> Households:
    return read_households(name, text.encode(), CODES, LIMITS)


def test_the_four_columns() -> None:
    found = read("boundary_code,latitude,longitude,people\nV1,10.12345,15.98765,5\nV2,-10.5,-15.25,3\n")
    assert found == Households(
        [Household("V1", 5, (10.123, 15.988)), Household("V2", 3, (-10.5, -15.25))], skipped={}
    )


def test_an_export_of_hcm_with_other_columns_in_between() -> None:
    found = read(
        "Head of household;localityCode;Phone;lat;lng;memberCount\nInvented Name;V1;0000;10,5;15,5;4\n"
    )
    assert found.used == [Household("V1", 4, (10.5, 15.5))]
    assert "Invented" not in repr(found)


def test_people_without_a_position_still_count() -> None:
    rows = ["V1,,,5", "V1,0,0,4", "V1,95,15,3", "V1,x,y,2"]
    found = read("\n".join(["code,lat,lon,people", *rows]))
    assert found.used == [Household("V1", people, None) for people in (5, 4, 3, 2)]


def test_rows_that_cannot_be_used_are_counted() -> None:
    rows = ["V1,1,1,5", "", " , , , ", "V9,1,1,5", ",1,1,5", "V1,1,1,", "V1,1,1,0", "V1,1,1,-2", "V1,1,1,2.5"]
    found = read("\n".join(["code,lat,lon,people", *rows, "V1,1,1,1001", "V1,1,1,1000", "V2"]))
    assert [h.people for h in found.used] == [5, 1000]
    assert found.skipped == {"not_in_the_area_of_the_plan": 1, "without_a_code_or_number_of_people": 7}


@pytest.mark.parametrize(
    ("text", "problem"),
    [
        ("", "boundary_code is missing"),
        ("code,lat,lon\nV1,1,1", "people is missing"),
        ("code,lat,latitude,lon,people\nV1,1,1,1,1", "latitude is there more than once"),
        ("code,lat,lon,people\n", "it has no rows"),
        ("code,lat,lon,people\nV9,1,1,1", "1 not in the area of the plan"),
        ("code,lat,lon,people\n" + "V1,1,1,1\n" * 20, "more than 20 rows"),
    ],
)
def test_a_file_that_cannot_be_used(text: str, problem: str) -> None:
    with pytest.raises(InvalidInputError, match=problem):
        read(text)


def test_only_csv() -> None:
    with pytest.raises(InvalidInputError, match="must be a CSV"):
        read("code,lat,lon,people\nV1,1,1,1", name="households.xlsx")
    with pytest.raises(InvalidInputError, match="not a readable CSV"):
        read_households("photo.csv", b"\x89PNG\x00\x00", CODES, LIMITS)
