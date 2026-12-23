"""Read uploaded files into raw cell grids. :func:`read_bytes` picks the reader by extension."""

from app.adapters.file_readers.base import RawSheet, ReadLimits, UnreadableFileError, is_blank
from app.adapters.file_readers.registry import file_type_of, read_bytes, supported_extensions

__all__ = [
    "RawSheet",
    "ReadLimits",
    "UnreadableFileError",
    "file_type_of",
    "is_blank",
    "read_bytes",
    "supported_extensions",
]
