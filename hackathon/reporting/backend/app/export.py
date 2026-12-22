"""Turns a report result into a downloadable file. Masking has already been applied by the engine."""

import csv
import io
from datetime import date

from openpyxl import Workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Font
from openpyxl.utils import get_column_letter

# A leading one of these can make a spreadsheet run a text value as a formula.
FORMULA_STARTS = ("=", "+", "-", "@", "\t", "\r")


def _csv_cell(value):
    if isinstance(value, str) and value.startswith(FORMULA_STARTS):
        return "'" + value
    return "" if value is None else value


def to_csv(result: dict) -> bytes:
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow([c["label"] for c in result["columns"]])
    writer.writerows([_csv_cell(row[c["key"]]) for c in result["columns"]] for row in result["rows"])
    return out.getvalue().encode("utf-8-sig")  # the mark tells Excel the file is UTF-8


def _write(sheet, row: int, column: int, value):
    if isinstance(value, str):
        value = ILLEGAL_CHARACTERS_RE.sub("", value)
    cell = sheet.cell(row=row, column=column, value=value)
    if isinstance(value, str):
        cell.data_type = "s"  # always text, never a formula
    return cell


def to_xlsx(result: dict) -> bytes:
    """A "Report" sheet with the rows, and an "About" sheet saying how they were worked out."""
    book = Workbook()
    sheet = book.active
    sheet.title = "Report"
    for x, column in enumerate(result["columns"], 1):
        _write(sheet, 1, x, column["label"]).font = Font(bold=True)
        longest = max([len(str(row[column["key"]] or "")) for row in result["rows"]] + [len(column["label"])])
        sheet.column_dimensions[get_column_letter(x)].width = min(longest + 2, 50)
    for y, row in enumerate(result["rows"], 2):
        for x, column in enumerate(result["columns"], 1):
            _write(sheet, y, x, row[column["key"]])
    sheet.freeze_panes = "A2"
    sheet.auto_filter.ref = sheet.dimensions

    about = book.create_sheet("About")
    for y, line in enumerate([result["title"], f"Downloaded {date.today()}", *result["logic"]], 1):
        _write(about, y, 1, line)
    about.column_dimensions["A"].width = 100

    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


FORMATS = {
    "csv": (to_csv, "text/csv; charset=utf-8"),
    "xlsx": (to_xlsx, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
}
