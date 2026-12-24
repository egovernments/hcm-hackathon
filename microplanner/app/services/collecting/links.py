"""The personal link of one health area (docs/database.md, Ch 14.5).

A link carries a token: which health area, which link of it, and a signature that only this server can make.
So nothing secret is stored, the same link can be shown again, and a higher link number ends the old one.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import re

from app.adapters.db.models import CollectionArea
from app.core.config import Settings
from app.core.errors import ConflictError

_PURPOSE = "fill-link:1"  # a signature made for something else is never a link
_TOKEN = re.compile(r"([a-z0-9_]{1,40})\.([1-9]\d{0,8})\.([A-Za-z0-9_-]{43})")


def check_links_possible(settings: Settings) -> None:
    _secret(settings)


def make_token(settings: Settings, area: CollectionArea) -> str:
    return f"{area.id}.{area.link_number}.{_sign(settings, area.id, area.link_number)}"


def read_token(settings: Settings, token: str) -> tuple[str, int] | None:
    """The health area and the number of its link; None if this server did not make it."""
    match = _TOKEN.fullmatch(token)
    if match is None or settings.link_secret is None:
        return None
    area_id, number, signature = match[1], int(match[2]), match[3]
    good = hmac.compare_digest(signature, _sign(settings, area_id, number))
    return (area_id, number) if good else None


def _sign(settings: Settings, area_id: str, number: int) -> str:
    digest = hmac.new(_secret(settings), f"{_PURPOSE}:{area_id}:{number}".encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode()


def _secret(settings: Settings) -> bytes:
    if settings.link_secret is None:
        raise ConflictError(
            "this server can't make links for the field yet: MP_LINK_SECRET is not set (see .env.example)"
        )
    return settings.link_secret.get_secret_value().encode()
