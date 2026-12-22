"""CSV -> one RawSheet named after the file. ``utf-8-sig`` also accepts files saved by Excel (BOM)."""

from __future__ import annotations

import csv
from pathlib import Path
from typing import ClassVar

from microplanner.adapters.file_readers.base import RawSheet


class CsvReader:
    extensions: ClassVar[tuple[str, ...]] = (".csv",)

    def read(self, file_id: str, path: Path) -> list[RawSheet]:
        with path.open(newline="", encoding="utf-8-sig") as fh:
            rows = [list(r) for r in csv.reader(fh)]
        return [RawSheet(file_id=file_id, sheet=path.stem, rows=rows)]
