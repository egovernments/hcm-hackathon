"""File storage behind a small interface: local disk today, HCM's filestore service later.

A *key* is a relative path such as ``uploads/mp_7f3a/uf_1.csv``. It is what ``uploaded_file.storage_path``
holds, so moving the files to another place does not change the database.
"""

from __future__ import annotations

from pathlib import Path
from typing import Protocol


class FileStore(Protocol):
    def save(self, key: str, data: bytes) -> None:
        """Store new bytes. An existing key is never overwritten."""

    def read(self, key: str) -> bytes:
        """The stored bytes. Raises FileNotFoundError."""

    def delete(self, key: str) -> None:
        """Remove the bytes; a missing key is fine."""


class LocalFileStore:
    def __init__(self, root: Path) -> None:
        self._root = root.resolve()

    def _path(self, key: str) -> Path:
        path = (self._root / key).resolve()
        if not path.is_relative_to(self._root):
            raise ValueError("a storage key must stay inside the storage folder")
        return path

    def save(self, key: str, data: bytes) -> None:
        path = self._path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("xb") as fh:
            fh.write(data)

    def read(self, key: str) -> bytes:
        return self._path(key).read_bytes()

    def delete(self, key: str) -> None:
        self._path(key).unlink(missing_ok=True)
