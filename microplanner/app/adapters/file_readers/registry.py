"""Pick the reader by file extension. Register new readers in ``READERS``."""

from __future__ import annotations

from pathlib import Path, PurePath

from app.adapters.file_readers.base import FileReader, RawSheet, ReadLimits, UnreadableFileError
from app.adapters.file_readers.csv_reader import CsvReader
from app.adapters.file_readers.xlsx_reader import XlsxReader
from app.core.config import get_settings

READERS: list[FileReader] = [CsvReader(), XlsxReader()]


def supported_extensions() -> list[str]:
    return [ext for r in READERS for ext in r.extensions]


def is_supported(name: str) -> bool:
    return PurePath(name).suffix.lower() in supported_extensions()


def read_bytes(file_id: str, name: str, data: bytes, limits: ReadLimits) -> list[RawSheet]:
    """Open an uploaded file. ``name`` (the user's file name) picks the reader and names a CSV's sheet."""
    suffix = PurePath(name).suffix.lower()
    for reader in READERS:
        if suffix in reader.extensions:
            return reader.read(file_id, name, data, limits)
    raise UnreadableFileError(f"Only {' and '.join(supported_extensions())} are supported")


def read_file(file_id: str, path: Path) -> list[RawSheet]:
    """The same for a file on disk, with the limits from the settings (used by the in-memory pipeline)."""
    return read_bytes(file_id, path.name, path.read_bytes(), ReadLimits.from_settings(get_settings()))
