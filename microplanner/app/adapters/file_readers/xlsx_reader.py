"""XLSX -> one RawSheet per worksheet (the results saved in the file, not the formulas).

Merged cells hold their value in the top-left cell only; the rest reads as blank, like any other
"same as above" cell (Ch 3, fill-down).

TODO(ingest owner): hidden sheets, comments/dropdowns as mapping hints.
"""

from __future__ import annotations

import io
import logging
import math
import zipfile
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import date, datetime, time
from typing import Any, ClassVar

from openpyxl import load_workbook

from app.adapters.file_readers.base import (
    RawSheet,
    ReadLimits,
    RowCollector,
    UnreadableFileError,
    is_blank,
    used_width,
)

log = logging.getLogger(__name__)


def _json_value(value: Any) -> Any:
    """Numbers, text and true/false stay as they are; dates become ISO text, so every cell fits in JSON."""
    if isinstance(value, datetime | date | time):
        return value.isoformat()
    if value is None or isinstance(value, str | int) or (isinstance(value, float) and math.isfinite(value)):
        return value
    return str(value)


def _check_unzipped_size(data: bytes, limits: ReadLimits) -> None:
    # zipfile never reads more than the declared size, so checking the declared sizes is enough.
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        if sum(entry.file_size for entry in archive.infolist()) > limits.max_unzipped_bytes:
            raise UnreadableFileError("This .xlsx file is too large once opened. Split it into smaller ones.")


@contextmanager
def _worksheets(data: bytes, *, results: bool) -> Iterator[list[Any]]:
    """``results=True`` gives the saved values, ``False`` the formulas themselves."""
    workbook = load_workbook(io.BytesIO(data), data_only=results, read_only=True)
    try:
        for ws in workbook.worksheets:
            # The size written in the file can be wrong, and openpyxl would silently cut the rows to it.
            ws.reset_dimensions()
        yield workbook.worksheets
    finally:
        workbook.close()


def _read_rows(ws: Any, limits: ReadLimits) -> list[list[Any]]:
    """All rows up to the last one with a value. Blank rows after it are only formatting."""
    collector = RowCollector(ws.title, limits)
    blank_rows = 0
    for raw in ws.iter_rows(values_only=True):
        row = [_json_value(v) for v in raw]
        width = used_width(row)
        if not width:
            blank_rows += 1
            continue
        for _ in range(blank_rows):
            collector.add([])
        blank_rows = 0
        collector.add(row[:width])
    return collector.rows


def _formulas_without_value(ws: Any, rows: list[list[Any]]) -> list[str]:
    """Formula cells that read as blank: the program that wrote the file never calculated them."""

    def has_value(cell: Any) -> bool:
        r, c = cell.row - 1, cell.column - 1
        return r < len(rows) and c < len(rows[r]) and not is_blank(rows[r][c])

    return [
        cell.coordinate
        for row in ws.iter_rows()
        for cell in row
        if cell.data_type == "f" and not has_value(cell)
    ]


def _read_sheets(file_id: str, data: bytes, limits: ReadLimits) -> list[RawSheet]:
    with _worksheets(data, results=True) as worksheets:
        if len(worksheets) > limits.max_sheets:
            raise UnreadableFileError(f"The file has more than {limits.max_sheets} sheets. Split it.")
        sheets = [RawSheet(file_id=file_id, sheet=ws.title, rows=_read_rows(ws, limits)) for ws in worksheets]
    with _worksheets(data, results=False) as worksheets:
        for sheet, ws in zip(sheets, worksheets, strict=True):
            sheet.formulas_without_value = _formulas_without_value(ws, sheet.rows)
    return sheets


class XlsxReader:
    file_type: ClassVar[str] = "xlsx"
    extensions: ClassVar[tuple[str, ...]] = (".xlsx",)

    def read(self, file_id: str, name: str, data: bytes, limits: ReadLimits) -> list[RawSheet]:
        try:
            _check_unzipped_size(data, limits)
            return _read_sheets(file_id, data, limits)
        except UnreadableFileError:
            raise
        except Exception as exc:  # a damaged file makes openpyxl raise almost any type
            log.warning("xlsx %s could not be opened: %s", file_id, type(exc).__name__)
            raise UnreadableFileError(
                "This .xlsx file is damaged or password-protected. "
                "Open it in Excel, save it without a password and upload that copy."
            ) from exc
