"""Accept a signed-in user of the HCM console in place of the access key.

HCM has no call that says who a token belongs to, so the token is confirmed by making one protected call
with it (a user search). That proves only that the caller holds a session HCM accepts for the tenant. It does not say who
they are or what they may do.

The token is never logged or kept: the cache is keyed by its SHA-256, and HCM's answer is reduced to a verdict.
"""
import hashlib
import time

import httpx

OK, REFUSED, UNAVAILABLE = "ok", "refused", "unavailable"
_KEEP = {OK: 300, REFUSED: 30}       # seconds; "unavailable" is never kept, so the next call asks again
_MAX_ENTRIES = 500
_MAX_TOKEN = 4096
# The user search is used because every signed-in role may call it; the project search answers 401 to
# some valid sessions. The id below matches no user, so the answer is empty: only the status is of interest.
# It is fixed here and never taken from the caller.
_NO_USER = "00000000-0000-0000-0000-000000000000"

class ConsoleSessions:
    def __init__(self, settings, transport=None):
        self.tenant = settings.hcm_tenant
        self.ready = bool(settings.hcm_url and settings.hcm_tenant)
        self.http = httpx.Client(base_url=settings.hcm_url, timeout=10, transport=transport) if self.ready else None
        self._seen = {}

    def check(self, token: str) -> str:
        if not self.ready:
            return UNAVAILABLE
        if not token or len(token) > _MAX_TOKEN:
            return REFUSED
        key = hashlib.sha256(token.encode()).hexdigest()
        now = time.monotonic()
        kept = self._seen.get(key)
        if kept and kept[1] > now:
            return kept[0]
        verdict = self._ask(token)
        if verdict in _KEEP:
            if len(self._seen) >= _MAX_ENTRIES:
                self._seen = {k: v for k, v in self._seen.items() if v[1] > now}
                if len(self._seen) >= _MAX_ENTRIES:
                    self._seen.clear()
            self._seen[key] = (verdict, now + _KEEP[verdict])
        return verdict

    def _ask(self, token: str) -> str:
        try:
            r = self.http.post("/user/_search", json={
                "RequestInfo": {"apiId": "Rainmaker", "authToken": token},
                "tenantId": self.tenant, "uuid": [_NO_USER], "pageSize": 1})
        except httpx.HTTPError:
            return UNAVAILABLE
        if r.status_code == 200:
            return OK
        if r.status_code in (401, 403):
            return REFUSED
        return UNAVAILABLE
