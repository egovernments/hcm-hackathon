"""Pick the reader by file extension. Register new readers in ``READERS``."""

from __future__ import annotations

from pathlib import Path

from microplanner.adapters.file_readers.base import FileReader, RawSheet
from microplanner.adapters.file_readers.csv_reader import CsvReader
from microplanner.adapters.file_readers.xlsx_reader import XlsxReader

READERS: list[FileReader] = [CsvReader(), XlsxReader()]


def supported_extensions() -> list[str]:
    return [ext for r in READERS for ext in r.extensions]


def read_file(file_id: str, path: Path) -> list[RawSheet]:
    suffix = path.suffix.lower()
    for reader in READERS:
        if suffix in reader.extensions:
            return reader.read(file_id, path)
    raise ValueError(f"unsupported file type {suffix!r} (supported: {', '.join(supported_extensions())})")
