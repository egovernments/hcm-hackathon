"""L1: awkward CSV and xlsx files are read completely, or refused with a reason the user can act on."""

from __future__ import annotations

import io
import zipfile
from dataclasses import replace
from datetime import datetime

import pytest

from app.adapters.file_readers import RawSheet, ReadLimits, UnreadableFileError, read_bytes
from app.core.config import Settings
from tests.conftest import FIXTURES
from tests.workbooks import with_wrong_size_tag, xlsx

LIMITS = ReadLimits.from_settings(Settings(_env_file=None))


def _read(name: str, data: bytes, limits: ReadLimits = LIMITS) -> list[RawSheet]:
    return read_bytes("F1", name, data, limits)


def test_story_file_has_11_rows_and_8_columns() -> None:
    [sheet] = _read("messy_microplan.csv", (FIXTURES / "messy_microplan.csv").read_bytes())
    assert (sheet.sheet, len(sheet.rows), sheet.total_columns()) == ("messy_microplan", 11, 8)


# ---------------------------------------------------------------- csv
@pytest.mark.parametrize("encoding", ["utf-8", "utf-8-sig", "cp1252"])
@pytest.mark.parametrize("delimiter", [",", ";", "\t"])
def test_csv_as_excel_writes_it(encoding: str, delimiter: str) -> None:
    text = "Village,Population\r\nDembé,600\r\n".replace(",", delimiter)
    [sheet] = _read("a.csv", text.encode(encoding))
    assert sheet.rows == [["Village", "Population"], ["Dembé", "600"]]


@pytest.mark.parametrize("name", ["plan.txt", "plan.tsv", "plan.csv"])
@pytest.mark.parametrize("mark, encoding", [(b"\xff\xfe", "utf-16-le"), (b"\xfe\xff", "utf-16-be")])
def test_unicode_text_as_excel_writes_it(name: str, mark: bytes, encoding: str) -> None:
    text = 'Health Area\tVillage\tPopulation\r\nHA Alpha\tDembé\t"1,200"\r\n'
    [sheet] = _read(name, mark + text.encode(encoding))
    assert sheet.sheet == "plan"
    assert sheet.rows == [["Health Area", "Village", "Population"], ["HA Alpha", "Dembé", "1,200"]]


def test_commas_in_a_tab_file_stay_in_their_cells() -> None:
    text = "Village\tKm\tRemarks\nKalgoa 1\t1,5\tflooded, use boat; call, first\nKalgoa 2\t2,5\t\n"
    [sheet] = _read("a.txt", text.encode())
    assert sheet.rows[1] == ["Kalgoa 1", "1,5", "flooded, use boat; call, first"]


def test_a_tab_in_a_comma_file_stays_in_its_cell() -> None:
    [sheet] = _read("a.csv", b"Village,Remarks\nKalgoa 1,flooded\tuse boat\n")
    assert sheet.rows[1] == ["Kalgoa 1", "flooded\tuse boat"]


def test_decimal_commas_do_not_hide_the_semicolons() -> None:
    text = "Village;Km;Nets\nKalgoa 1;1,5;2,5\nKalgoa 2;2,5;3,5\n"
    [sheet] = _read("a.csv", text.encode())
    assert sheet.rows[1] == ["Kalgoa 1", "1,5", "2,5"]


def test_comma_file_may_contain_semicolons() -> None:
    [sheet] = _read("a.csv", b"Village,Remarks\nKalgoa 1,flooded; use boat; call first\n")
    assert sheet.rows[1] == ["Kalgoa 1", "flooded; use boat; call first"]


@pytest.mark.parametrize("data", [b"\xff\xd8\xff\xe0\x00\x10JFIF", b"\xff\xfe\x00\x00a", b"\xff\xfeabc"])
def test_binary_file_with_a_text_extension_is_refused(data: bytes) -> None:
    with pytest.raises(UnreadableFileError, match="not a readable CSV or text file"):
        _read("photo.csv", data)


# ---------------------------------------------------------------- xlsx
def test_wrong_size_tag_does_not_cut_rows() -> None:
    data = with_wrong_size_tag(xlsx({"S": [["Village", "Pop"], ["Kalgoa 1", 900]]}))
    assert _read("a.xlsx", data)[0].rows == [["Village", "Pop"], ["Kalgoa 1", 900]]


def test_formatting_below_the_data_adds_no_rows_but_gaps_are_kept() -> None:
    [sheet] = _read("a.xlsx", xlsx({"S": [["Village"], [], ["Kalgoa 1"]]}, coloured_cell="C40"))
    assert sheet.rows == [["Village"], [], ["Kalgoa 1"]]  # row 3 stays row 3
    assert sheet.total_columns() == 1


def test_cell_types_fit_in_json() -> None:
    [sheet] = _read("a.xlsx", xlsx({"S": [["  Dembé ", 900, 1.5, True, datetime(2026, 1, 2), "   "]]}))
    assert sheet.cells_by_letter(0) == {
        "A": "  Dembé ",  # exactly as typed
        "B": 900,
        "C": 1.5,
        "D": True,
        "E": "2026-01-02T00:00:00",
    }


def test_formula_without_saved_result_is_reported() -> None:
    [sheet] = _read("a.xlsx", xlsx({"S": [["Village", "Pop"], ["Kalgoa 1", 900], ["Sum", "=SUM(B2:B2)"]]}))
    assert sheet.formulas_without_value == ["B3"]
    assert "B" not in sheet.cells_by_letter(2)


def test_formula_with_saved_result_is_read_and_not_reported() -> None:
    data = xlsx({"S": [["Pop"], ["=1+1"]]})
    out = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(data)) as source, zipfile.ZipFile(out, "w") as target:
        for name in source.namelist():
            content = source.read(name)
            if name.endswith("sheet1.xml"):  # what Excel saves: the formula and its result
                assert b"<v />" in content or b"<v></v>" in content or b"<v/>" in content
                for empty in (b"<v />", b"<v></v>", b"<v/>"):
                    content = content.replace(empty, b"<v>2</v>")
            target.writestr(name, content)
    [sheet] = _read("a.xlsx", out.getvalue())
    assert sheet.rows == [["Pop"], [2]]
    assert sheet.formulas_without_value == []


@pytest.mark.parametrize("data", [b"", b"\xff\xd8\xff\xe0 a photo", xlsx({"S": [["x"]]})[:-200]])
def test_damaged_xlsx_is_refused(data: bytes) -> None:
    with pytest.raises(UnreadableFileError, match="damaged or password-protected"):
        _read("photo.xlsx", data)


@pytest.mark.parametrize("name", ["photo_of_register.jpg", "macros.xlsm", "old.xls", "no_extension"])
def test_other_file_types_are_refused(name: str) -> None:
    with pytest.raises(UnreadableFileError, match=r"^Only \.csv, \.tsv, \.txt and \.xlsx are supported$"):
        _read(name, b"anything")


# ---------------------------------------------------------------- limits
def test_limits_are_exact() -> None:
    small = replace(LIMITS, max_rows=3, max_columns=2, max_sheets=2)
    fits = [["a", "b"]] * 3
    assert len(_read("a.xlsx", xlsx({"S": fits, "T": fits}), small)) == 2
    assert len(_read("a.csv", b"a,b\n" * 3, small)[0].rows) == 3

    with pytest.raises(UnreadableFileError, match="more than 3 rows"):
        _read("a.xlsx", xlsx({"S": [*fits, ["a"]]}), small)
    with pytest.raises(UnreadableFileError, match="more than 3 rows"):
        _read("a.csv", b"a,b\n" * 4, small)
    with pytest.raises(UnreadableFileError, match="more than 2 columns"):
        _read("a.csv", b"a,b,c\n", small)
    with pytest.raises(UnreadableFileError, match="more than 2 sheets"):
        _read("a.xlsx", xlsx({"S": fits, "T": fits, "U": fits}), small)


def test_zip_bomb_is_refused_before_it_is_opened() -> None:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("xl/worksheets/sheet1.xml", b"0" * 2_000_000)
    assert len(out.getvalue()) < 10_000
    with pytest.raises(UnreadableFileError, match="too large once opened"):
        _read("bomb.xlsx", out.getvalue(), replace(LIMITS, max_unzipped_bytes=1_000_000))
