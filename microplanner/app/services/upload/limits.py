"""How large a file from outside may be."""

from __future__ import annotations

from app.core.config import Settings
from app.core.errors import TooLargeError


def check_size(data: bytes, settings: Settings) -> None:
    if len(data) > settings.max_upload_bytes:
        raise TooLargeError(f"the file is larger than {settings.max_upload_bytes // (1024 * 1024)} MB")
