"""Sign-in pass-through for the page.

The right design is for the HCM gateway to accept the page's origin, so that the browser
signs in to HCM itself and no password passes through this service. This is the fallback for
where that is not available: HCM refuses requests from another origin, so the page cannot
call its token endpoint directly.

What it holds to: it forwards only to the token endpoint of the HCM this service is set up
with; it returns the token, its lifetime, and the user's name, roles and tenant, and nothing
else; it keeps nothing; it never logs or repeats the username, the password or the token;
its errors are its own words, never HCM's; and it limits attempts."""

from __future__ import annotations

import base64
import logging
import threading
import time
from collections.abc import Callable

import httpx

from app.errors import CrosswalkError
from app.settings import Settings

log = logging.getLogger(__name__)
_MOST_KEYS = 10_000


class AttemptLimit:
    """At most so many attempts per key in a window of time. Every attempt counts, allowed or
    not, so guessing cannot continue at the edge of the limit. A key is never dropped while
    it is inside its window: when the store is full, expired keys go, and if it is still
    full a new key is refused rather than an old one forgotten."""

    def __init__(
        self,
        most: int,
        window: float,
        clock: Callable[[], float] = time.monotonic,
        most_keys: int = _MOST_KEYS,
        count_refused: bool = True,
    ):
        self._most, self._window, self._clock, self._most_keys = most, window, clock, most_keys
        # A limit shared by everyone must not count the attempts it refuses, or a caller who
        # keeps trying would keep everyone else locked out.
        self._count_refused = count_refused
        self._lock = threading.Lock()
        self._seen: dict[str, list[float]] = {}

    def allow(self, key: str) -> bool:
        now = self._clock()
        with self._lock:
            if key not in self._seen and len(self._seen) >= self._most_keys:
                self._seen = {
                    k: times for k, times in self._seen.items() if now - times[-1] < self._window
                }
                if len(self._seen) >= self._most_keys:
                    return False
            recent = [at for at in self._seen.get(key, []) if now - at < self._window]
            if not self._count_refused and len(recent) >= self._most:
                self._seen[key] = recent
                return False
            recent.append(now)
            self._seen[key] = recent[-(self._most + 1) :]
            return len(recent) <= self._most


def caller_address(peer: str | None, forwarded: str, hops: int) -> str:
    """The address attempts are counted against. X-Forwarded-For is whatever the caller
    cares to send, except for the entries added by the proxies in front of this service.
    With `hops` such proxies, the caller is the entry that many from the end; with none,
    the header is ignored."""
    entries = [entry.strip() for entry in forwarded.split(",") if entry.strip()]
    if hops > 0 and len(entries) >= hops:
        return entries[-hops]
    return peer or "unknown"


def refused() -> CrosswalkError:
    return CrosswalkError(
        401, "SIGN_IN_REFUSED", "That username, password or tenant was not accepted"
    )


class SignIn:
    def __init__(
        self,
        settings: Settings,
        client: httpx.Client | None = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._settings = settings
        self._client = client
        window = settings.signin_window_seconds
        # The address can be forged behind a proxy; the limit per username is the one that holds.
        self._per_user = AttemptLimit(settings.signin_attempts_per_user, window, clock)
        self._per_address = AttemptLimit(settings.signin_attempts_per_address, window, clock)
        self._overall = AttemptLimit(
            settings.signin_attempts_total, window, clock, count_refused=False
        )

    @property
    def available(self) -> bool:
        return self._settings.live and self._settings.signin_enabled

    def sign_in(self, username: str, password: str, tenant: str, address: str) -> dict:
        settings = self._settings
        if not self.available:
            raise CrosswalkError(404, "SIGN_IN_OFF", "Sign-in is not available on this service")
        # The caller's own limits first. The limit shared by everyone is charged only for an
        # attempt that passed them, so one blocked caller cannot use it up for the rest.
        allowed = (
            self._per_address.allow(address)
            and self._per_user.allow(f"{tenant}\n{username.casefold()}")
            and self._overall.allow("all")
        )
        if not allowed:
            raise CrosswalkError(429, "TOO_MANY_ATTEMPTS", "Too many attempts. Wait a few minutes")
        client = self._client or httpx.Client(
            base_url=settings.hcm_url, timeout=settings.hcm_timeout_seconds
        )
        basic = base64.b64encode(f"{settings.hcm_client_id}:".encode()).decode()
        form = {
            "username": username,
            "password": password,
            "tenantId": tenant,
            "grant_type": "password",
            "scope": "read",
            "userType": settings.hcm_user_type,
        }
        try:
            # The destination is fixed by settings: nothing in the request can choose it.
            answer = client.post(
                settings.hcm_signin_path, data=form, headers={"Authorization": f"Basic {basic}"}
            )
        except httpx.HTTPError as error:
            log.warning("sign-in could not reach HCM: error=%s", type(error).__name__)
            raise CrosswalkError(502, "HCM_UNREACHABLE", "HCM could not be reached") from None
        if answer.status_code >= 500:
            log.warning("sign-in failed at HCM: status=%s", answer.status_code)
            raise CrosswalkError(502, "HCM_ERROR", "HCM could not sign anyone in just now")
        try:
            body = answer.json() if answer.status_code == 200 else {}
        except ValueError:
            body = {}
        token = body.get("access_token") if isinstance(body, dict) else None
        if not token:
            raise refused()  # HCM's own text is never passed on: it can repeat the username
        user = body.get("UserRequest") or {}
        return {
            "token": token,
            "expiresInSeconds": body.get("expires_in"),
            "user": {
                "name": user.get("name"),
                "tenantId": user.get("tenantId") or tenant,
                "roles": sorted(
                    {role.get("code") for role in user.get("roles") or [] if role.get("code")}
                ),
            },
        }
