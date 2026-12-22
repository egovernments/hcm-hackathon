"""The reader interface and its output, :class:`RawSheet` (Layer 1, step 2).

A reader turns one file into one RawSheet per sheet: a plain grid of cell values, nothing interpreted.
Values only (D10): spreadsheet formulas are ignored, we read the cached values.

Add a format = write a class with ``extensions`` and ``read()`` and register it in ``registry.py``.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any, ClassVar, Protocol

from openpyxl.utils import get_column_letter
from pydantic import BaseModel, ConfigDict


class RawSheet(BaseModel):
    model_config = ConfigDict(extra="forbid")
    file_id: str
    sheet: str
    rows: list[list[Any]]  # rows[r][c] = cell value; r, c are 0-based

    def cell_ref(self, r: int, c: int) -> str:
        """0-based (r, c) -> spreadsheet reference, e.g. (3, 3) -> "D4"."""
        return f"{get_column_letter(c + 1)}{r + 1}"


class FileReader(Protocol):
    extensions: ClassVar[tuple[str, ...]]

    def read(self, file_id: str, path: Path) -> list[RawSheet]: ...
