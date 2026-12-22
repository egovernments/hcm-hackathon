"""Session tokens with an expiry, and a failed-login limiter. In memory, standard library only.
`clock` is a module-level function so tests can move time without sleeping."""
import math
import secrets
import threading
import time

from . import config as C

clock = time.time
_MAX_KEYS = 10000            # bounds memory if someone sprays random user IDs


class SessionStore:
    """token -> (user id, absolute expiry). A token stops working at expiry or when revoked."""

    def __init__(self):
        self._s = {}
        self._lock = threading.Lock()

    def create(self, user_id):
        tok, now = secrets.token_urlsafe(24), clock()
        with self._lock:
            for t in [t for t, (_, exp) in self._s.items() if exp <= now]:
                del self._s[t]
            self._s[tok] = (user_id, now + C.SESSION_TTL_SECONDS)
        return tok

    def user_id(self, tok):
        if not tok:
            return None
        with self._lock:
            rec = self._s.get(tok)
            if rec is None:
                return None
            if rec[1] <= clock():
                del self._s[tok]
                return None
            return rec[0]

    def revoke(self, tok):
        with self._lock:
            return self._s.pop(tok, None) is not None


class LoginLimiter:
    """Counts failed sign-ins in a sliding window. Two limits apply:
    - per (client address, user id): C.LOGIN_MAX_FAILURES  -> stops guessing from one place;
    - per user id from anywhere:     C.LOGIN_USER_MAX_FAILURES -> caps guessing spread over many addresses.
    The same limits apply to unknown user ids, so the response never reveals whether an account exists."""

    def __init__(self):
        self._f = {}
        self._lock = threading.Lock()

    def _live(self, key, now):
        ts = [t for t in self._f.get(key, []) if t > now - C.LOGIN_WINDOW_SECONDS]
        if ts:
            self._f[key] = ts
        else:
            self._f.pop(key, None)
        return ts

    def retry_after(self, ip, user):
        """Seconds the caller must wait, or 0 if the attempt may proceed."""
        now, wait = clock(), 0
        with self._lock:
            for key, limit in (((ip, user), C.LOGIN_MAX_FAILURES), (("*", user), C.LOGIN_USER_MAX_FAILURES)):
                ts = self._live(key, now)
                if len(ts) >= limit:
                    wait = max(wait, math.ceil(ts[-limit] + C.LOGIN_WINDOW_SECONDS - now))
        return max(wait, 1) if wait else 0

    def _limit(self, key):
        return C.LOGIN_USER_MAX_FAILURES if key[0] == "*" else C.LOGIN_MAX_FAILURES

    def _make_room(self, now, protect):
        """Bound memory WITHOUT ever forgetting a lockout. (Clearing the whole table would let anyone reset a lockout by
        spraying random user ids.) Order: expired entries, then entries that are not locked out (one-off guesses, fewest
        failures first), and only as a last resort the oldest locked entry. The entries being updated right now (`protect`)
        are never evicted, otherwise a new target could never accumulate failures once the table is full of lockouts."""
        for k in list(self._f):
            self._live(k, now)
        if len(self._f) < _MAX_KEYS:
            return
        others = [k for k in self._f if k not in protect]
        unlocked = sorted((k for k in others if len(self._f[k]) < self._limit(k)), key=lambda k: (len(self._f[k]), self._f[k][-1]))
        for k in unlocked[: max(2, len(self._f) - _MAX_KEYS // 2)]:
            del self._f[k]
        while len(self._f) >= _MAX_KEYS:
            candidates = [k for k in self._f if k not in protect]
            if not candidates:
                break
            del self._f[min(candidates, key=lambda k: self._f[k][-1])]

    def fail(self, ip, user):
        now = clock()
        with self._lock:
            keys = ((ip, user), ("*", user))
            if len(self._f) >= _MAX_KEYS - 1:          # a failure adds up to two keys
                self._make_room(now, set(keys))
            for key in keys:
                self._f.setdefault(key, []).append(now)

    def success(self, ip, user):
        with self._lock:
            self._f.pop((ip, user), None)

    def reset(self):
        with self._lock:
            self._f.clear()


sessions = SessionStore()
limiter = LoginLimiter()
