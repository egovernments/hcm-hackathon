"""One shared password in front of the whole API, for a server that anyone can reach.

HTTP Basic, so a browser asks for it by itself and the web app needs no login screen. It says that the
caller belongs to the team, not who they are: that stays the X-User-Id header until the HCM login exists.
"""

from __future__ import annotations

import base64
import binascii
import secrets

from pydantic import SecretStr
from starlette.datastructures import Headers
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

# /health says only that the server runs. The people in the field have a signed link and no password; what
# they can open and change is checked there (Ch 14.5).
OPEN_PATHS = frozenset({"/health", "/fill", "/fill/submit", "/fill/not-mine"})


def password_in(authorization: str | None) -> bytes | None:
    """The password of an ``Authorization: Basic`` header; the user name before it is not looked at."""
    scheme, _, encoded = (authorization or "").partition(" ")
    if scheme.lower() != "basic":
        return None
    try:
        _, separator, password = base64.b64decode(encoded, validate=True).partition(b":")
    except (binascii.Error, ValueError):
        return None
    return password if separator else None


class SharedPassword:
    """Refuses a request before its body is read. Covers /docs and unknown paths too."""

    def __init__(self, app: ASGIApp, password: SecretStr) -> None:
        self._app = app
        self._password = password.get_secret_value().encode()

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "lifespan" or scope.get("path") in OPEN_PATHS or self._allowed(scope):
            await self._app(scope, receive, send)
            return
        refusal = JSONResponse(
            {"detail": "This server needs its access password"},
            status_code=401,
            headers={"WWW-Authenticate": 'Basic realm="microplanner", charset="UTF-8"'},
        )
        await refusal(scope, receive, send)

    def _allowed(self, scope: Scope) -> bool:
        given = password_in(Headers(scope=scope).get("authorization"))
        return given is not None and secrets.compare_digest(given, self._password)
