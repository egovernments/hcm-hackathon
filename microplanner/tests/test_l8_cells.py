"""Writing numbers into an Excel file changes those cells and nothing else (Ch 13.3)."""

from __future__ import annotations

import io
import zipfile
from typing import Any

import pytest
from openpyxl import load_workbook

from app.adapters.file_writers import CellsNotWritableError, write_numbers
from tests.hcm_file import SHEET, hcm_file
from tests.workbooks import xlsx

NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'


def _parts(data: bytes) -> dict[str, bytes]:
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        return {name: archive.read(name) for name in archive.namelist()}


def _with_part(data: bytes, name: str, content: bytes) -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        for part, old in _parts(data).items():
            archive.writestr(part, content if part == name else old)
    return out.getvalue()


def _written(sheet_xml: str, numbers: dict[tuple[int, int], int | float | None]) -> str:
    """The XML of a one-sheet file after writing ``numbers``."""
    name = "xl/worksheets/sheet1.xml"
    data = _with_part(xlsx({"S": [[1]]}), name, sheet_xml.encode())
    return _parts(write_numbers(data, "S", numbers))[name].decode()


def _rows(rows: str, numbers: dict[tuple[int, int], int | float | None]) -> str:
    before, after = f"<worksheet {NS}><sheetData>", "</sheetData></worksheet>"
    result = _written(before + rows + after, numbers)
    assert result.startswith(before)
    assert result.endswith(after)
    return result[len(before) : -len(after)]


# ---------------------------------------------------------------- the whole file
def test_only_the_sheet_changes_and_only_its_cells() -> None:
    data = hcm_file(targets={"TST_A_V2": {"HCM_ADMIN_CONSOLE_TARGET": 7}})
    new = write_numbers(data, SHEET, {(3, 5): 208, (3, 6): 1040, (4, 5): None})
    old_parts, new_parts = _parts(data), _parts(new)
    assert list(old_parts) == list(new_parts)
    assert [n for n in old_parts if old_parts[n] != new_parts[n]] == ["xl/worksheets/sheet4.xml"]
    before, after = load_workbook(io.BytesIO(data)), load_workbook(io.BytesIO(new))
    changed: dict[str, Any] = {}
    for sheet in before:
        for row in sheet.iter_rows():
            for cell in row:
                now = after[sheet.title].cell(cell.row, cell.column)
                assert now.style_id == cell.style_id
                if now.value != cell.value:
                    changed[cell.coordinate] = (cell.value, now.value)
    assert changed == {"E3": (None, 208), "F3": (None, 1040), "E4": (7, None)}


def test_keeps_name_date_and_compression_of_the_parts() -> None:
    data = hcm_file()

    def entries(content: bytes) -> list[tuple[Any, ...]]:
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            return [(e.filename, e.date_time, e.compress_type) for e in archive.infolist()]

    assert entries(write_numbers(data, SHEET, {(3, 5): 1})) == entries(data)


def test_a_link_from_the_folder_of_the_workbook() -> None:
    """openpyxl links to "/xl/worksheets/sheet1.xml", HCM's Excel library to "worksheets/sheet1.xml"."""
    links = "xl/_rels/workbook.xml.rels"
    data = xlsx({"S": [[1]]})
    relative = _parts(data)[links].replace(b'"/xl/', b'"')
    assert relative != _parts(data)[links]
    new = write_numbers(_with_part(data, links, relative), "S", {(1, 1): 2})
    assert load_workbook(io.BytesIO(new))["S"]["A1"].value == 2


# ---------------------------------------------------------------- how programs write a cell
@pytest.mark.parametrize(
    ("row", "expected"),
    [
        ('<c r="B2" s="5"/>', '<c r="B2" s="5"><v>9</v></c>'),
        ('<c r="B2" s="5" />', '<c r="B2" s="5"><v>9</v></c>'),
        ('<c r="B2"></c>', '<c r="B2"><v>9</v></c>'),
        ('<c r="B2" t="s" s="5"><v>3</v></c>', '<c r="B2" s="5"><v>9</v></c>'),  # was a text
        ('<c r="B2" t="inlineStr"><is><t>a &gt; b</t></is></c >', '<c r="B2"><v>9</v></c>'),
        ('<c r="B2"><v/></c>', '<c r="B2"><v>9</v></c>'),
        ('<c r="A2"/><c r="C2"/>', '<c r="A2"/><c r="B2"><v>9</v></c><c r="C2"/>'),  # between two cells
        ('<c r="A2"><v>1</v></c>', '<c r="A2"><v>1</v></c><c r="B2"><v>9</v></c>'),  # at the end
        ('<c r="C2"/>', '<c r="B2"><v>9</v></c><c r="C2"/>'),
        ("<c/><c/>", '<c/><c r="B2"><v>9</v></c>'),  # the reference may be left out
    ],
)
def test_forms_of_a_cell(row: str, expected: str) -> None:
    assert _rows(f'<row r="2">{row}</row>', {(2, 2): 9}) == f'<row r="2">{expected}</row>'


def test_several_cells_and_rows() -> None:
    rows = '<row><c><v>1</v></c></row><row r="5"><c r="Z5"/></row><row r="6"><c r="A6"/></row>'
    new = _rows(rows, {(1, 1): 0.5, (5, 26): 8, (5, 27): 9, (5, 3): 7})
    assert new == (
        '<row><c r="A1"><v>0.5</v></c></row>'
        '<row r="5"><c r="C5"><v>7</v></c><c r="Z5"><v>8</v></c><c r="AA5"><v>9</v></c></row>'
        '<row r="6"><c r="A6"/></row>'
    )


def test_tags_with_a_prefix() -> None:
    sheet = (
        f'<x:worksheet {NS.replace("xmlns", "xmlns:x")}><x:sheetData><x:row r="1">'
        '<x:c r="A1"/><x:c r="B1" s="2"><x:v>1</x:v></x:c></x:row></x:sheetData></x:worksheet>'
    )
    new = _written(sheet, {(1, 1): 4, (1, 2): 5, (1, 3): 6})
    assert (
        '<x:c r="A1"><x:v>4</x:v></x:c><x:c r="B1" s="2"><x:v>5</x:v></x:c><x:c r="C1"><x:v>6</x:v></x:c>'
    ) in new


# ---------------------------------------------------------------- what is refused
@pytest.mark.parametrize(
    ("rows", "message"),
    [
        ('<row r="2"><c r="B2"><f>A1*2</f><v>3</v></c></row>', "cell B2 has a formula"),
        ('<row r="1"><c r="B1"/></row>', "no row 2"),
        ('<row r="2"/>', "no row 2"),
    ],
)
def test_refuses(rows: str, message: str) -> None:
    with pytest.raises(CellsNotWritableError, match=message):
        _rows(rows, {(2, 2): 9})


def test_a_formula_next_to_the_cell_stays() -> None:
    rows = '<row r="2"><c r="A2"><f>1+1</f><v>2</v></c><c r="B2"/></row>'
    assert "<f>1+1</f>" in _rows(rows, {(2, 2): 9})


def test_refuses_a_document_type_and_utf16() -> None:
    sheet = f"<worksheet {NS}><sheetData/></worksheet>"
    with pytest.raises(CellsNotWritableError, match="document type"):
        _written(f'<!DOCTYPE w [<!ENTITY a "b">]>{sheet}', {})
    data = _with_part(xlsx({"S": [[1]]}), "xl/worksheets/sheet1.xml", sheet.encode("utf-16"))
    with pytest.raises(CellsNotWritableError, match="UTF-8"):
        write_numbers(data, "S", {})


def test_refuses_a_part_that_is_there_twice() -> None:
    out = io.BytesIO(xlsx({"S": [[1]]}))
    with zipfile.ZipFile(out, "a") as archive, pytest.warns(UserWarning, match="Duplicate name"):
        archive.writestr("xl/worksheets/sheet1.xml", b"<other/>")
    with pytest.raises(CellsNotWritableError, match="same name"):
        write_numbers(out.getvalue(), "S", {(1, 1): 2})


def test_an_unknown_sheet() -> None:
    with pytest.raises(CellsNotWritableError, match="can't be found"):
        write_numbers(xlsx({"S": [[1]]}), "T", {(1, 1): 2})
