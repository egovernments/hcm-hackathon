"""Sign-in with an HCM account. The service asks HCM to check the name and password; it keeps neither.

After a sign-in the service holds only: the user's HCM id, a display name and the role codes, in memory,
for the life of the session. The HCM token is not kept, and nothing from the exchange is logged.
"""
import base64
import json
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

SESSION_HOURS = 10
MAX_TRIES, WINDOW = 5, 60  # sign-in attempts per address per minute
_CLIENT = base64.b64encode(b"egov-user-client:").decode()  # HCM's public web-client id; it is not a secret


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


class Sessions:
    """Signed-in people, in memory. A restart signs everyone out."""

    def __init__(self, login=hcm_login, allowed_roles=(), now=time.time):
        self.login, self.allowed, self.now = login, set(allowed_roles), now
        self._by_token, self._tries, self._lock = {}, {}, threading.Lock()

    def sign_in(self, hcm_url, tenant, username, password, address=""):
        if not isinstance(username, str) or not isinstance(password, str) or not username.strip() or not password:
            raise SignInFailed("Enter your HCM user name and password.")
        with self._lock:
            recent = [t for t in self._tries.get(address, []) if t > self.now() - WINDOW]
            if len(recent) >= MAX_TRIES:
                raise SignInFailed("Too many attempts. Wait a minute and try again.")
            self._tries[address] = recent + [self.now()]
        user = self.login(hcm_url, tenant, username.strip()[:100], password[:200])
        if self.allowed and not self.allowed & set(user["roles"]):
            raise SignInFailed("This HCM account does not have a supervisor role for this screen.")
        token = secrets.token_urlsafe(32)
        with self._lock:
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
