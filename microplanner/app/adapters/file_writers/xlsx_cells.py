"""Write numbers into some cells of an .xlsx file and leave everything else exactly as it is.

openpyxl can't do this: it reads a workbook into its own model and writes a new file, without the parts it
does not know. Here only the bytes of the changed cells are replaced, inside the XML of their sheet. The
other parts of the file (an .xlsx file is a zip of XML parts) are copied unread.
"""

from __future__ import annotations

import io
import posixpath
import zipfile
from collections import defaultdict
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from xml.parsers import expat

from openpyxl.utils.cell import column_index_from_string, coordinate_from_string, get_column_letter

WORKBOOK = "xl/workbook.xml"
WORKBOOK_LINKS = "xl/_rels/workbook.xml.rels"

Cell = tuple[int, int]  # row, column; both start at 1
Number = int | float
Attributes = dict[str, str]


class CellsNotWritableError(ValueError):
    """These cells can't be changed safely. The message is shown to the user."""


@dataclass(frozen=True)
class _Patch:
    """Replace the bytes from ``start`` to ``end``; an empty range inserts."""

    start: int
    end: int
    new: bytes


def write_numbers(data: bytes, sheet: str, numbers: Mapping[Cell, Number | None]) -> bytes:
    """``None`` empties the cell. A cell keeps its format; its row must exist in the file."""
    out = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(data)) as source, zipfile.ZipFile(out, "w") as target:
        entries = source.infolist()
        if len({entry.filename for entry in entries}) != len(entries):
            raise CellsNotWritableError("the file has two parts with the same name")
        try:
            part = _part_of(source, sheet)
        except (KeyError, StopIteration):  # valid, but not laid out the way Excel and Apache POI do it
            raise CellsNotWritableError("the sheet can't be found inside the file") from None
        for entry in entries:
            content = source.read(entry)
            if entry.filename == part:
                content = _write_cells(content, numbers)
            target.writestr(entry, content)  # the entry keeps its name, date and compression
    return out.getvalue()


# ---------------------------------------------------------------- reading the XML
def _local(name: str) -> str:
    """``x:row`` -> ``row``: the prefix is the choice of the program that wrote the file."""
    return name.rsplit(":", 1)[-1]


def _parse(
    xml: bytes,
    on_start: Callable[[str, Attributes, int], None],
    on_end: Callable[[str, int], None] = lambda name, at: None,
) -> None:
    """Both get the name as written, and the byte where the parser is.

    At the end of ``<c></c>`` that is before ``</c>``; at the end of ``<c/>`` it is behind it.
    """

    def refuse(*_: object) -> None:  # Excel never writes one, and entities could make a small file huge
        raise CellsNotWritableError("the file has a document type declaration")

    parser = expat.ParserCreate()
    parser.StartDoctypeDeclHandler = refuse
    parser.StartElementHandler = lambda name, attributes: on_start(name, attributes, parser.CurrentByteIndex)
    parser.EndElementHandler = lambda name: on_end(name, parser.CurrentByteIndex)
    parser.Parse(xml, True)


def _part_of(archive: zipfile.ZipFile, sheet: str) -> str:
    """The workbook gives the sheet a link id, and its links say which part that is."""
    link_ids: dict[str, str] = {}
    targets: dict[str, str] = {}

    def on_sheet(name: str, attributes: Attributes, _: int) -> None:
        if _local(name) == "sheet":
            link_ids[attributes["name"]] = next(v for k, v in attributes.items() if _local(k) == "id")

    def on_link(name: str, attributes: Attributes, _: int) -> None:
        if _local(name) == "Relationship":
            targets[attributes["Id"]] = attributes["Target"]

    _parse(archive.read(WORKBOOK), on_sheet)
    _parse(archive.read(WORKBOOK_LINKS), on_link)
    # "worksheets/sheet5.xml" starts from the folder of the workbook, "/xl/worksheets/..." from the top.
    return posixpath.normpath(posixpath.join("/xl", targets[link_ids[sheet]])).lstrip("/")


# ---------------------------------------------------------------- the cells
def _write_cells(xml: bytes, numbers: Mapping[Cell, Number | None]) -> bytes:
    if b"\0" in xml:  # UTF-16; what we insert is ASCII
        raise CellsNotWritableError("the sheet is not written in UTF-8")
    finder = _CellFinder(xml, numbers)
    _parse(xml, finder.on_start, finder.on_end)
    if missing := finder.missing_rows():
        raise CellsNotWritableError(f"the sheet has no row {missing[0]}")
    pieces, position = [], 0
    for patch in finder.patches:
        pieces += [xml[position : patch.start], patch.new]
        position = patch.end
    return b"".join([*pieces, xml[position:]])


class _CellFinder:
    """Walks through a sheet and notes which bytes have to change."""

    def __init__(self, xml: bytes, numbers: Mapping[Cell, Number | None]) -> None:
        self.patches: list[_Patch] = []
        self._xml = xml
        self._numbers = numbers
        self._waiting: dict[int, list[int]] = defaultdict(list)  # row -> columns, the next one last
        for row, column in sorted(numbers, reverse=True):
            self._waiting[row].append(column)
        self._row = self._column = 0
        self._changing: tuple[int, str | None] | None = None  # the cell we are in: its start and its format

    def missing_rows(self) -> list[int]:
        return sorted(row for row, columns in self._waiting.items() if columns)

    def on_start(self, name: str, attributes: Attributes, at: int) -> None:
        kind = _local(name)
        if kind == "row":  # the numbers may be left out: then it is the next row, or the next cell
            self._row, self._column = int(attributes.get("r", self._row + 1)), 0
        elif kind == "c":
            reference = attributes.get("r")
            self._column = _column(reference) if reference else self._column + 1
            self._insert_before(self._column, name, at)
            if self._next() == self._column:
                self._changing = (at, attributes.get("s"))
        elif kind == "f" and self._changing:
            # Other cells can share this formula, and the file keeps a list of all formulas.
            raise CellsNotWritableError(f"cell {get_column_letter(self._column)}{self._row} has a formula")

    def on_end(self, name: str, at: int) -> None:
        kind = _local(name)
        if kind == "c" and self._changing:
            start, style = self._changing
            self._changing = None
            end = self._xml.index(b">", at) + 1 if self._at_closing_tag(name, at) else at
            self.patches.append(_Patch(start, end, self._new_cell(name, style)))
        elif kind == "row" and self._at_closing_tag(name, at):
            self._insert_before(None, name.removesuffix("row") + "c", at)

    def _next(self) -> int | None:
        waiting = self._waiting.get(self._row)
        return waiting[-1] if waiting else None

    def _insert_before(self, column: int | None, name: str, at: int) -> None:
        """Cells that the file leaves out because they are empty. ``None``: all that is left of the row."""
        while (new := self._next()) is not None and (column is None or new < column):
            self.patches.append(_Patch(at, at, self._new_cell(name, None)))

    def _at_closing_tag(self, name: str, at: int) -> bool:
        tag = b"</" + name.encode()
        return self._xml.startswith(tag, at) and self._xml[at + len(tag)] in b"> \t\r\n"

    def _new_cell(self, name: str, style: str | None) -> bytes:
        column = self._waiting[self._row].pop()
        number = self._numbers[self._row, column]
        format_ = f' s="{int(style)}"' if style else ""
        start = f'<{name} r="{get_column_letter(column)}{self._row}"{format_}'
        if number is None:
            return f"{start}/>".encode()
        value = name.removesuffix("c") + "v"
        return f"{start}><{value}>{number!r}</{value}></{name}>".encode()


def _column(reference: str) -> int:
    """ "H3" -> 8"""
    return int(column_index_from_string(coordinate_from_string(reference)[0]))
