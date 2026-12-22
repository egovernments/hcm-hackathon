"""Superset: people sign in with Keycloak, one sign-in button per tenant. Put this in superset_config.py, last:

    from superset_signin import *

Files it needs (see README): /identity/hcm_identity.py on the Python path, and this tool's client file named by IDENTITY_CLIENT.

- A Superset user is `TENANT.username`, so the same username in two tenants is two people.
- Roles come from the token only, and are set again at sign-in and each time the token is renewed (10 minutes at most).
  The two role names are the ones platform/access makes: what someone may do, and which rows they see.
  If either is missing in Superset, the person is refused. A role given by hand in Superset disappears at the next renewal.
- Superset's own `admin` account can no longer use the sign-in page. It still works for scripts, through /api/v1/security/login.
"""
import logging, os, re, time, unicodedata, urllib.parse

from cachelib.file import FileSystemCache
from flask import current_app, jsonify, redirect, request, session
from flask_appbuilder.security.manager import AUTH_OAUTH
from superset.security import SupersetSecurityManager

from hcm_identity import SignIn, SignInError, load

__all__ = ["AUTH_TYPE", "AUTH_USER_REGISTRATION", "AUTH_ROLES_SYNC_AT_LOGIN", "OAUTH_PROVIDERS", "CUSTOM_SECURITY_MANAGER", "FLASK_APP_MUTATOR",
           "SESSION_SERVER_SIDE", "SESSION_TYPE", "SESSION_CACHELIB", "SESSION_COOKIE_NAME", "SESSION_COOKIE_HTTPONLY", "SESSION_COOKIE_SAMESITE", "PERMANENT_SESSION_LIFETIME", "SESSION_REFRESH_EACH_REQUEST", "REPORT_BRIDGE_ACCESS_TOKEN"]
log = logging.getLogger("hcm.signin")

_client = load("superset")
_signin = SignIn(_client, os.environ.get("SUPERSET_PUBLIC_URL", os.environ.get("SUPERSET_URL", "http://127.0.0.1:8517")))

AUTH_TYPE = AUTH_OAUTH
AUTH_USER_REGISTRATION = True      # a person's account is made at their first sign-in
AUTH_ROLES_SYNC_AT_LOGIN = True
OAUTH_PROVIDERS = [{
    "name": i["tenant"], "icon": "fa-key", "token_key": "access_token",
    "remote_app": {"client_id": _client["client"], "client_secret": i["clientSecret"], "server_metadata_url": f"{i['issuer']}/.well-known/openid-configuration",
                   "client_kwargs": {"scope": "openid", "code_challenge_method": "S256"}},
} for i in _client["issuers"]]

# The renewal token must not sit in a cookie, so sessions are kept on the server. All workers share this folder.
SESSION_SERVER_SIDE, SESSION_TYPE = True, "cachelib"
SESSION_CACHELIB = FileSystemCache(os.environ.get("SUPERSET_SESSIONS", "/app/superset_home/sessions"), threshold=5000, mode=0o600)
SESSION_COOKIE_NAME, SESSION_COOKIE_HTTPONLY, SESSION_COOKIE_SAMESITE = "hcm_superset", True, "Lax"  # its own name: ports of one host share cookies
PERMANENT_SESSION_LIFETIME = 36000
# Write a session only when it changed. Otherwise a slow request from the page before writes back an old copy, and the sign-in under way is lost.
SESSION_REFRESH_EACH_REQUEST = False


def _slug(s):  # the same rule as platform/access/lib/compile.mjs; a name it would hash finds no role here, so it is refused
    s = "".join(c for c in unicodedata.normalize("NFKD", s) if not "\u0300" <= c <= "\u036f").lower()
    return re.sub(r"^_|_$", "", re.sub(r"[^a-z0-9]+", "_", s))


def role_names(p):
    """What someone may do, and which rows they see. Anything unclear raises: exactly one role, some places, some campaigns."""
    if len(p.roles) != 1 or not p.areas or not p.campaigns:
        raise SignInError("NO_ACCESS", f"{p.id} needs exactly one role, an area and a campaign", 403)
    tenant = p.tenant.lower()
    places = "all" if "*" in p.areas else "_and_".join(sorted("_".join(_slug(x) for x in a.split("/")) for a in p.areas))
    some = "" if "*" in p.campaigns else "_" + _slug(" ".join(p.campaigns))
    return [f"hcm_{tenant}_{p.roles[0]}", f"hcm_{tenant}_at_{places}{some}"]


class KeycloakSecurityManager(SupersetSecurityManager):
    def get_oauth_user_info(self, provider, resp):
        person = _signin.verify(resp["access_token"])
        if person.tenant != provider:
            raise SignInError("TENANT_MISMATCH", "The sign-in answers for another tenant.")
        self._hcm_roles(person)  # refuse before anything is stored
        current_app.session_interface.regenerate(session)  # a new session id at sign-in
        _remember(person, resp)
        mail, other = person.email, self.find_user(email=person.email) if person.email else None
        if not mail or (other and other.username != person.id):
            mail = f"{person.id.lower()}@no-email.invalid"  # Superset wants every address to be different
        return {"username": person.id, "first_name": person.name, "last_name": person.tenant, "email": mail, "hcm_person": person}

    def _hcm_roles(self, person):
        names = role_names(person)
        roles = [self.find_role(n) for n in names]
        if not all(roles):
            raise SignInError("NO_ACCESS", f"{person.id}: Superset has no role {[n for n, r in zip(names, roles) if not r]}. Run platform/access apply.", 403)
        return roles

    def _oauth_calculate_user_roles(self, userinfo):  # only what the token says; no default role is added
        return self._hcm_roles(userinfo["hcm_person"])


CUSTOM_SECURITY_MANAGER = KeycloakSecurityManager


def _remember(person, tokens):
    session["hcm"] = {"tenant": person.tenant, "sub": person.sub, "user": person.id, "until": person.expiresAt, "access": tokens["access_token"], "refresh": tokens["refresh_token"], "id_token": tokens.get("id_token")}
    session.pop("oauth", None)


def REPORT_BRIDGE_ACCESS_TOKEN(user):
    """For the bridge's "Make a report" button: this person's own current token, which also names the bridge. hcm_check has just renewed it if it was old."""
    h = session.get("hcm")
    if not h or h["user"] != user.username or h["until"] <= time.time():
        raise SignInError("NOT_SIGNED_IN", "Sign in again.")
    return h["access"]


def _renew(sm, user, now):
    """Ask Keycloak again. True: still the same person, with roles brought up to date. False: the sign-in has ended."""
    h = session["hcm"]
    try:
        t = _signin._post(h["tenant"], "token", grant_type="refresh_token", refresh_token=h["refresh"])
        p = _signin.verify(t["access_token"])
        if (p.sub, p.id) != (h["sub"], user.username): raise SignInError("NOT_VALID", "This sign-in changed person.")
        roles = sm._hcm_roles(p)
    except SignInError as e:
        if e.status == 503: raise
        log.warning("%s signed out: %s", user.username, e.message)
        return False
    if {r.id for r in roles} != {r.id for r in user.roles}:
        user.roles = roles
        sm.update_user(user)
    _remember(p, {"id_token": h["id_token"], **t})
    return True


def FLASK_APP_MUTATOR(app):  # if superset_config.py needs its own, let that one call this one too
    @app.before_request
    def hcm_check():
        if "_user_id" not in session or request.path.startswith(("/static/", "/health")): return None
        h = session.get("hcm")
        if request.path.rstrip("/") == "/logout":
            session.clear()
            if not h: return None
            q = {"post_logout_redirect_uri": _signin.origin + "/", **({"id_token_hint": h["id_token"]} if h.get("id_token") else {"client_id": _client["client"]})}
            return redirect(f"{_signin.tenants[h['tenant']]['issuer']}/protocol/openid-connect/logout?{urllib.parse.urlencode(q)}")
        ok = False
        if h:  # a session from before this was switched on has no `hcm`, and ends here
            if h["until"] - time.time() > 30: return None
            sm = current_app.appbuilder.sm
            user = sm.get_user_by_id(session["_user_id"])
            try:
                ok = bool(user and user.is_active and user.username == h["user"]) and _renew(sm, user, time.time())
            except SignInError:
                return jsonify(message="Sign-in is not available right now. Try again shortly."), 503
        if ok: return None
        session.clear()
        if request.method == "GET" and "text/html" in request.headers.get("Accept", ""): return redirect("/login/?" + urllib.parse.urlencode({"next": request.full_path.rstrip("?")}))
        return jsonify(message="Your sign-in has ended. Sign in again."), 401

    # Before every other check, so nothing answers on an ended sign-in.
    hooks = app.before_request_funcs[None]
    hooks.insert(0, hooks.pop())
