"""Send a file to the browser."""

from __future__ import annotations

from fastapi import Response

JSON = "application/json"
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def attachment(name: str, data: bytes, media_type: str, *, no_store: bool = False) -> Response:
    """``name`` is made by us, never the user's. ``no_store``: nothing on the way may keep a copy."""
    headers = {
        "Content-Disposition": f'attachment; filename="{name}"',
        "X-Content-Type-Options": "nosniff",
    }
    if no_store:
        headers["Cache-Control"] = "no-store"
    return Response(data, media_type=media_type, headers=headers)
