"""The reader interface and its output, :class:`RawSheet` (Layer 1, step 2).

A reader turns the bytes of one file into one RawSheet per sheet: a plain grid of cell values, nothing
interpreted. Values only (D10): spreadsheet formulas are ignored, we read the results saved with them.

Add a format = write a class with ``extensions`` and ``read()`` and register it in ``registry.py``.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, ClassVar, Protocol, Self

from openpyxl.utils import get_column_letter
from pydantic import BaseModel, ConfigDict, Field

from app.core.config import Settings


class UnreadableFileError(ValueError):
    """The file cannot be used. The message is shown to the user, so it says what to do about it."""


@dataclass(frozen=True)
class ReadLimits:
    """How big a file may be once opened. A small xlsx can unpack to something huge."""

    max_unzipped_bytes: int
    max_sheets: int
    max_rows: int  # per sheet
    max_columns: int  # per sheet

    @classmethod
    def from_settings(cls, settings: Settings) -> Self:
        return cls(
            max_unzipped_bytes=settings.max_unzipped_bytes,
            max_sheets=settings.max_sheets,
            max_rows=settings.max_sheet_rows,
            max_columns=settings.max_sheet_columns,
        )


def is_blank(value: Any) -> bool:
    return value is None or (isinstance(value, str) and not value.strip())


def used_width(row: list[Any]) -> int:
    """Number of columns up to the last cell that holds something."""
    return next((i for i in range(len(row), 0, -1) if not is_blank(row[i - 1])), 0)


class RawSheet(BaseModel):
    model_config = ConfigDict(extra="forbid")
    file_id: str
    sheet: str
    rows: list[list[Any]]  # rows[r][c] = cell value; r, c are 0-based
    # Cells whose formula has no saved result: they read as blank although the user sees a number.
    formulas_without_value: list[str] = Field(default_factory=list)

    def cell_ref(self, r: int, c: int) -> str:
        """0-based (r, c) -> spreadsheet reference, e.g. (3, 3) -> "D4"."""
        return f"{get_column_letter(c + 1)}{r + 1}"

    def total_columns(self) -> int:
        return max(map(used_width, self.rows), default=0)

    def cells_by_letter(self, r: int) -> dict[str, Any]:
        """The non-empty cells of 0-based row ``r``: {"C": "Kalgoa 2", "D": "831"}."""
        return {get_column_letter(c + 1): v for c, v in enumerate(self.rows[r]) if not is_blank(v)}


class RowCollector:
    """Collects the rows of one sheet and stops as soon as the sheet is over a limit."""

    def __init__(self, sheet: str, limits: ReadLimits) -> None:
        self.rows: list[list[Any]] = []
        self._sheet = sheet
        self._limits = limits

    def add(self, row: list[Any]) -> None:
        if len(self.rows) >= self._limits.max_rows:
            raise UnreadableFileError(
                f'Sheet "{self._sheet}" has more than {self._limits.max_rows} rows. '
                "Split it into smaller files."
            )
        if used_width(row) > self._limits.max_columns:
            raise UnreadableFileError(
                f'Sheet "{self._sheet}" has more than {self._limits.max_columns} columns. '
                "Remove the ones that are not part of the microplan."
            )
        self.rows.append(row)


class FileReader(Protocol):
    file_type: ClassVar[str]  # stored in uploaded_file.file_type
    extensions: ClassVar[tuple[str, ...]]

    def read(self, file_id: str, name: str, data: bytes, limits: ReadLimits) -> list[RawSheet]:
        """``name`` is the user's file name. Raises :class:`UnreadableFileError`."""
