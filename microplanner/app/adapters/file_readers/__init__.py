"""Read uploaded files into raw cell grids. :func:`read_bytes` picks the reader by extension."""

from app.adapters.file_readers.base import RawSheet, ReadLimits, UnreadableFileError
from app.adapters.file_readers.registry import is_supported, read_bytes, read_file, supported_extensions

__all__ = [
    "RawSheet",
    "ReadLimits",
    "UnreadableFileError",
    "is_supported",
    "read_bytes",
    "read_file",
    "supported_extensions",
]
