"""Sign-in with an HCM account, in two ways. Either the service asks HCM to check a name and password, and keeps
neither; or, inside the HCM Console, it asks HCM about the login the console already holds.

After a sign-in the service holds only: the user's HCM id, a display name and the role codes, in memory,
for the life of the session. The HCM token is not kept, and nothing from the exchange is logged.
"""
import base64
import json
import re
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

SESSION_HOURS = 10
MAX_TRIES, WINDOW = 5, 60  # sign-in attempts per address per minute
_CLIENT = base64.b64encode(b"egov-user-client:").decode()  # HCM's public web-client id; it is not a secret
EXPIRED = "Your HCM Console session is not valid any more. Sign in to the HCM Console again."
ID = re.compile(r"[0-9a-fA-F-]{20,64}")  # HCM tokens and user ids are UUIDs


class SignInFailed(Exception):
    """Shown to the person as it is. Never carries HCM's own response, which can hold a token."""


def hcm_login(hcm_url, tenant, username, password, timeout=15):
    """Ask HCM to check the login. Returns dict(id, name, roles). Raises SignInFailed."""
    form = urllib.parse.urlencode(dict(username=username, password=password, grant_type="password", scope="read", tenantId=tenant, userType="EMPLOYEE"))
    url = hcm_url.rstrip("/") + "/user/oauth/token"
    if not url.startswith(("https://", "http://")):
        raise SignInFailed("The HCM address is not set up correctly.")
    req = urllib.request.Request(url, data=form.encode(), method="POST",  # noqa: S310 - scheme checked above
                                 headers={"Content-Type": "application/x-www-form-urlencoded", "Authorization": "Basic " + _CLIENT})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:  # noqa: S310
            body = json.loads(r.read())
    except urllib.error.HTTPError as e:
        with e:
            raise SignInFailed("HCM did not accept this name and password." if e.code in (400, 401, 403) else "HCM could not be reached. Try again.") from None
    except (urllib.error.URLError, TimeoutError, ValueError):
        raise SignInFailed("HCM could not be reached. Try again.") from None
    user = body.get("UserRequest") or {}
    if not body.get("access_token") or not user.get("uuid"):
        raise SignInFailed("HCM did not accept this name and password.")
    roles = sorted({r.get("code") for r in user.get("roles") or [] if r.get("code")})
    return dict(id=user["uuid"], name=str(user.get("name") or user.get("userName") or "HCM user")[:60], roles=roles)


def hcm_user(hcm_url, tenant, token, user_id, timeout=15):
    """Check the login the HCM Console already holds, and read that user's name and roles. Returns dict(id, name, roles).

    HCM's gateway refuses the request when the token is not a live one. HCM offers no "whose token is this" call
    through its gateway, so the user id is the one the console states: checked to exist, not proven to own the token.
    """
    url = hcm_url.rstrip("/") + "/user/_search"
    if not url.startswith(("https://", "http://")):
        raise SignInFailed("The HCM address is not set up correctly.")
    ask = dict(RequestInfo=dict(apiId="six-pm-sharp", authToken=token, msgId="1|en_IN"), tenantId=tenant, uuid=[user_id], pageSize=1)
    req = urllib.request.Request(url, data=json.dumps(ask).encode(), headers={"Content-Type": "application/json"})  # noqa: S310 - scheme checked above
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:  # noqa: S310
            found = (json.loads(r.read()).get("user") or [None])[0]
    except urllib.error.HTTPError as e:
        with e:
            raise SignInFailed(EXPIRED if e.code in (400, 401, 403) else "HCM could not be reached. Try again.") from None
    except (urllib.error.URLError, TimeoutError, ValueError, AttributeError):
        raise SignInFailed("HCM could not be reached. Try again.") from None
    if not isinstance(found, dict) or found.get("uuid") != user_id or found.get("active") is False:
        raise SignInFailed(EXPIRED)
    roles = sorted({r.get("code") for r in found.get("roles") or [] if r.get("code")})
    return dict(id=user_id, name=str(found.get("name") or "HCM user")[:60], roles=roles)


class Sessions:
    """Signed-in people, in memory. A restart signs everyone out."""

    def __init__(self, login=hcm_login, allowed_roles=(), now=time.time, who=hcm_user):
        self.login, self.who, self.allowed, self.now = login, who, set(allowed_roles), now
        self._by_token, self._tries, self._lock = {}, {}, threading.Lock()

    def _count_try(self, address, limit):
        """One more attempt from this address, or SignInFailed when it has had too many. Forgets attempts older than the window."""
        with self._lock:
            since = self.now() - WINDOW
            self._tries = {a: [t for t in ts if t > since] for a, ts in self._tries.items() if any(t > since for t in ts)}
            recent = self._tries.get(address, [])
            if len(recent) >= limit:
                raise SignInFailed("Too many attempts. Wait a minute and try again.")
            self._tries[address] = recent + [self.now()]

    def sign_in(self, hcm_url, tenant, username, password, address=""):
        if not isinstance(username, str) or not isinstance(password, str) or not username.strip() or not password:
            raise SignInFailed("Enter your HCM user name and password.")
        self._count_try(address, MAX_TRIES)
        return self._open(self.login(hcm_url, tenant, username.strip()[:100], password[:200]))

    def sign_in_with_token(self, hcm_url, tenant, token, user_id, address=""):
        """The HCM Console is already signed in: its token is checked with HCM and then dropped."""
        if not all(isinstance(v, str) and ID.fullmatch(v) for v in (token, user_id)):
            raise SignInFailed("Sign in to the HCM Console first.")
        self._count_try(address, MAX_TRIES * 4)  # a page load asks once, so the console needs more room than a typed password
        return self._open(self.who(hcm_url, tenant, token, user_id))

    def _open(self, user):
        if self.allowed and not self.allowed & set(user["roles"]):
            raise SignInFailed("This HCM account does not have a supervisor role for this screen.")
        token = secrets.token_urlsafe(32)
        with self._lock:
            self._by_token = {t: u for t, u in self._by_token.items() if u["until"] >= self.now()}  # forget sessions that have run out
            self._by_token[token] = dict(user, until=self.now() + SESSION_HOURS * 3600)
        return token, user

    def user(self, token):
        with self._lock:
            s = self._by_token.get(token or "")
            if s and s["until"] < self.now():
                del self._by_token[token]
                s = None
            return dict(id=s["id"], name=s["name"], roles=s["roles"]) if s else None

    def sign_out(self, token):
        with self._lock:
            self._by_token.pop(token or "", None)
