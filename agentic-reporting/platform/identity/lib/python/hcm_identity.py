"""Who is asking? Checks Keycloak tokens, and signs people in with a browser (OIDC code flow with PKCE).

One file, needing only PyJWT with cryptography, so it can also be mounted into Superset. The Node twin is ../node/index.mjs.

    verify = Verifier(trusted(), audience="storage")        # for a service that only receives tokens
    person = verify(token)                                  # Person, or SignInError
    sign_in = SignIn(load("writer"), os.environ.get("WRITER_URL", "http://127.0.0.1:8527"))   # for an app people open; see README

Empty roles, areas or campaigns mean no access. This file says who someone is; platform/access says what they may do.
"""
import base64, hashlib, hmac, json, os, re, secrets, threading, time, urllib.error, urllib.parse, urllib.request
from dataclasses import asdict, dataclass
from pathlib import Path

import jwt

HERE = Path(__file__).resolve().parent  # ../../ is platform/identity; mounted elsewhere, set IDENTITY_ISSUERS or IDENTITY_CLIENT


def trusted(path=None):
    """Trusted sign-ins, without secrets."""
    return json.loads(Path(path or os.environ.get("IDENTITY_ISSUERS") or HERE / "../../issuers.json").read_text())["issuers"]


def load(client, path=None):
    """One tool's client and its secret for each tenant."""
    return json.loads(Path(path or os.environ.get("IDENTITY_CLIENT") or HERE / f"../../state/clients/{client}.json").read_text())


class SignInError(Exception):
    def __init__(self, code, message, status=401):
        super().__init__(message)
        self.code, self.message, self.status = code, message, status


@dataclass(frozen=True)
class Person:
    id: str
    sub: str
    tenant: str
    dataTenant: str
    username: str
    name: str
    email: str | None
    roles: tuple
    areas: tuple
    campaigns: tuple
    expiresAt: int
    dict = asdict


def _list(v):
    return tuple(x for x in (v if isinstance(v, list) else [v]) if isinstance(x, str) and x)


def _down(what):
    return SignInError("KEYCLOAK_UNAVAILABLE", f"{what} is not available right now. Try again shortly.", 503)


class _Keys:
    """One realm's public keys. An unknown key id fetches them again, at most every `cooldown` seconds, so rotation needs no restart.
    A try that fails counts as well. Without any usable key nobody can sign in, so then the pause is only five seconds."""
    def __init__(self, url, cooldown, max_age=600):
        self.url, self.cooldown, self.max_age = url, cooldown, max_age
        self.keys, self.at, self.tried, self.lock = {}, None, None, threading.Lock()

    def usable(self): return self.at is not None and time.monotonic() - self.at <= self.max_age

    def get(self, kid):
        key = self.keys.get(kid)
        if key and self.usable(): return key  # without the lock: a good token never waits for somebody else's made-up key id
        with self.lock:
            pause = self.cooldown if self.usable() else min(self.cooldown, 5)
            if not (self.usable() and kid in self.keys) and (self.tried is None or time.monotonic() - self.tried >= pause):
                try:
                    with urllib.request.urlopen(self.url, timeout=5) as r:
                        found = json.load(r)["keys"]
                    self.keys = {k["kid"]: jwt.PyJWK(k, "RS256") for k in found if k.get("kty") == "RSA" and k.get("use", "sig") == "sig"}
                    self.at = time.monotonic()
                except (OSError, ValueError, KeyError, jwt.PyJWTError): pass  # the keys we have stay good until max_age
                finally: self.tried = time.monotonic()
            if not self.usable(): raise SignInError("KEYS_UNAVAILABLE", "Sign-in cannot be checked right now. Try again shortly.", 503)
            return self.keys.get(kid)


def near(issuer):
    """Where our servers reach this Keycloak: `privateUrl` if there is one. Tokens and browsers always keep the issuer's own address."""
    return issuer.get("privateUrl") or issuer["issuer"]


def names(issuer):
    """Every name one Keycloak may sign with. `alsoIssuer` is for a change of address: the same realm and the same keys, known by both names until the old one is taken off the list."""
    also = issuer.get("alsoIssuer") or []
    if also and not issuer.get("privateUrl"): raise ValueError("alsoIssuer needs privateUrl: one place to fetch the keys, whichever name a sign-in carries")
    return list(dict.fromkeys([issuer["issuer"], *also]))


_current = {}


def named(issuer):
    """The name Keycloak goes by now, asked at most once a minute. It must be one we were told to trust."""
    all_ = names(issuer)
    if len(all_) == 1: return all_[0]
    at, name = _current.get(near(issuer), (0, None))
    if name and time.monotonic() - at < 60: return name
    try:
        with urllib.request.urlopen(f"{near(issuer)}/.well-known/openid-configuration", timeout=5) as r: name = json.load(r)["issuer"]
    except (OSError, ValueError, KeyError) as e: raise _down("Sign-in") from e
    if name not in all_: raise _down("Sign-in")
    _current[near(issuer)] = (time.monotonic(), name)
    return name


class Verifier:
    def __init__(self, issuers, audience, max_age=600, leeway=10, key_cooldown=30):
        if not audience or not issuers: raise ValueError("Verifier needs an audience and at least one trusted issuer")
        self.audience, self.max_age, self.leeway = audience, max_age, leeway
        self.known = {}
        for i in issuers:
            keys = _Keys(i.get("jwksUri") or f"{near(i)}/protocol/openid-connect/certs", key_cooldown)
            for name in names(i): self.known[name] = ({**i, "issuer": name}, keys)

    def claims(self, token, audience=None, typ="Bearer", max_age=None):
        """Checked claims and the issuer they came from. `person` is what most callers want."""
        try:
            head = jwt.get_unverified_header(token)
            iss = jwt.decode(token, options={"verify_signature": False}).get("iss")
        except (jwt.PyJWTError, ValueError, TypeError, AttributeError, RecursionError) as e:  # RecursionError: nested too deep to read
            raise SignInError("NOT_A_TOKEN", "This is not a sign-in token.") from e
        entry = self.known.get(iss) if isinstance(iss, str) else None
        if not entry: raise SignInError("UNKNOWN_ISSUER", "This sign-in comes from a place we do not trust.")
        issuer, keys = entry
        key = keys.get(head.get("kid")) if head.get("alg") == "RS256" else None
        if not key: raise SignInError("NOT_VALID", "This sign-in could not be verified.")
        try:
            c = jwt.decode(token, key.key, algorithms=["RS256"], audience=audience or self.audience, issuer=issuer["issuer"], leeway=self.leeway, options={"require": ["exp", "iat", "sub", "aud", "iss"]})
        except jwt.ExpiredSignatureError as e: raise SignInError("EXPIRED", "This sign-in has expired. Sign in again.") from e
        except (jwt.InvalidAudienceError, jwt.MissingRequiredClaimError) as e:
            wrong = isinstance(e, jwt.InvalidAudienceError) or getattr(e, "claim", "") == "aud"
            raise SignInError("WRONG_AUDIENCE", "This sign-in is for another tool.") if wrong else SignInError("NOT_VALID", "This sign-in could not be verified.") from e
        except (jwt.PyJWTError, RecursionError) as e: raise SignInError("NOT_VALID", "This sign-in could not be verified.") from e
        if time.time() - c["iat"] > (max_age or self.max_age) + self.leeway: raise SignInError("EXPIRED", "This sign-in is too old. Sign in again.")
        # An ID token is signed by the same key but is not permission to call anything.
        if c.get("typ") != typ: raise SignInError("NOT_VALID", "This is not the right kind of token.")
        if c.get("tenant") != issuer["tenant"]: raise SignInError("TENANT_MISMATCH", "This sign-in names a tenant its issuer does not serve.")
        return c, issuer

    def __call__(self, token):
        c, issuer = self.claims(token)
        user = c.get("preferred_username")
        if not isinstance(user, str) or not user: raise SignInError("NOT_VALID", "This sign-in names nobody.")
        access = c.get("realm_access")
        roles = _list(access.get("roles") if isinstance(access, dict) else None)
        return Person(id=f"{issuer['tenant']}.{user}", sub=c["sub"], tenant=issuer["tenant"], dataTenant=issuer["dataTenant"], username=user, name=c.get("name") or user, email=c.get("email"),
                      roles=tuple(r for r in roles if not re.fullmatch(r"offline_access|uma_authorization|default-roles-.*", r)), areas=_list(c.get("areas")), campaigns=_list(c.get("campaigns")), expiresAt=c["exp"])


def bearer(authorization):
    """The token in an Authorization header; None if there is no header; an error for anything else."""
    if not authorization: return None
    m = re.fullmatch(r"(?i)bearer +(\S+)", authorization)
    if not m: raise SignInError("NOT_A_TOKEN", "Only Bearer sign-in is accepted.")
    return m[1]


class _Shelf:
    """Keeps values in memory for a while. For more than one worker process, give SignIn a shared one with the same three methods."""
    def __init__(self, ttl, most=5000): self.ttl, self.most, self.d, self.lock = ttl, most, {}, threading.Lock()
    def put(self, v):
        k = secrets.token_urlsafe(32)
        with self.lock:
            if len(self.d) >= self.most: self.d.pop(next(iter(self.d)))
            self.d[k] = (time.time() + self.ttl, v)
        return k
    def get(self, k):
        with self.lock:
            until, v = self.d.get(k, (0, None))
            return v if until > time.time() else None
    def pop(self, k):
        with self.lock:
            until, v = self.d.pop(k, (0, None))
            return v if until > time.time() else None


class SignIn:
    """The browser sign-in, without a web framework: each method returns where to send the browser and which cookie to set.

    Cookies: `login_cookie` ties a started sign-in to one browser; `session_cookie` holds only a random key, never a token.
    Set both HttpOnly, SameSite=Lax, Path=/, and Secure on https (`secure` says which).
    """
    def __init__(self, client, base_url, path="/auth", **verifier):
        base = urllib.parse.urlsplit(base_url)
        self.client, self.origin, self.secure = client, f"{base.scheme}://{base.netloc}", base.scheme == "https"
        self.redirect_uri = f"{self.origin}{path}/callback"
        self.tenants = {i["tenant"]: i for i in client["issuers"]}
        self.verify = Verifier(client["issuers"], client["client"], **verifier)
        # Browsers share cookies between ports of one host, so the name carries the tool and the port.
        self.session_cookie = f"hcm_{client['client']}_{base.port or (443 if self.secure else 80)}"
        self.login_cookie = self.session_cookie + "_login"
        self.pending, self.sessions = _Shelf(600), _Shelf(36000)

    def _post(self, tenant, what, **data):
        i = self.tenants[tenant]
        # Basic client authentication: both parts are form-encoded first (RFC 6749, 2.3.1).
        auth = base64.b64encode(":".join(urllib.parse.quote(x, safe="") for x in (self.client["client"], i["clientSecret"])).encode()).decode()
        req = urllib.request.Request(f"{near(i)}/protocol/openid-connect/{what}", urllib.parse.urlencode(data).encode(), {"Authorization": f"Basic {auth}"})
        try:
            with urllib.request.urlopen(req, timeout=10) as r: return json.loads(r.read() or b"{}")
        except urllib.error.HTTPError as e:
            if e.code < 500: raise SignInError("REFUSED", "Keycloak did not confirm this sign-in. Start again.") from e
            raise _down("Sign-in") from e
        except (OSError, ValueError) as e: raise _down("Sign-in") from e

    def _next(self, url):
        full = urllib.parse.urlsplit(urllib.parse.urljoin(self.origin + "/", (url or "/").replace("\\", "/")))
        return urllib.parse.urlunsplit(("", "", full.path or "/", full.query, "")) if f"{full.scheme}://{full.netloc}" == self.origin and not full.path.startswith("//") else "/"

    def begin(self, tenant, next="/"):
        """-> (address to send the browser to, value for login_cookie)"""
        if tenant not in self.tenants: raise SignInError("UNKNOWN_TENANT", "That organisation is not known here.", 404)
        verifier, nonce = secrets.token_urlsafe(48), secrets.token_urlsafe(24)
        state = self.pending.put((tenant, verifier, nonce, self._next(next)))
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
        q = {"client_id": self.client["client"], "response_type": "code", "scope": "openid", "redirect_uri": self.redirect_uri, "state": state, "nonce": nonce, "code_challenge": challenge, "code_challenge_method": "S256"}
        return f"{named(self.tenants[tenant])}/protocol/openid-connect/auth?{urllib.parse.urlencode(q)}", state

    def finish(self, query, login_cookie):
        """`query`: the callback's parameters as a dict. -> (address inside the app, value for session_cookie)"""
        state = query.get("state") or ""
        if not login_cookie or not hmac.compare_digest(state.encode(), login_cookie.encode()) or not (p := self.pending.pop(state)):
            raise SignInError("START_AGAIN", "This sign-in was not started here, or it took too long. Start again.", 400)
        tenant, verifier, nonce, next_ = p
        if query.get("error") or not query.get("code") or (query.get("iss") and query["iss"] not in names(self.tenants[tenant])):
            raise SignInError("REFUSED", "Keycloak did not confirm this sign-in. Start again.")
        t = self._post(tenant, "token", grant_type="authorization_code", code=query["code"], redirect_uri=self.redirect_uri, code_verifier=verifier)
        who, _ = self.verify.claims(t.get("id_token"), typ="ID")
        person = self.verify(t.get("access_token"))
        if not hmac.compare_digest(str(who.get("nonce")), nonce) or who["sub"] != person.sub or person.tenant != tenant:
            raise SignInError("NOT_VALID", "This sign-in does not match.")
        return next_, self.sessions.put({"person": person, "tokens": t, "lock": threading.Lock()})

    def access(self, authorization=None, session_cookie=None, method="GET", origin=None):
        """-> (Person, access token), or None when nobody is signed in. A bad token raises; it never counts as nobody."""
        token = bearer(authorization)
        if token: return self.verify(token), token
        s = self.sessions.get(session_cookie) if session_cookie else None
        if not s: return None
        # The cookie travels with requests made by other pages too, so a change must come from our own page.
        if method not in ("GET", "HEAD", "OPTIONS") and origin != self.origin: raise SignInError("OTHER_SITE", "This change came from another page.", 403)
        with s["lock"]:
            if s["person"].expiresAt - time.time() < 30:
                # Renewing asks Keycloak again, so a changed role, a closed account or a sign-out elsewhere takes effect within one token's life.
                try:
                    t = self._post(s["person"].tenant, "token", grant_type="refresh_token", refresh_token=s["tokens"]["refresh_token"])
                    person = self.verify(t["access_token"])
                    if person.sub != s["person"].sub: raise SignInError("NOT_VALID", "This sign-in changed person.")
                    s["person"], s["tokens"] = person, {**s["tokens"], **t}
                except SignInError as e:
                    if e.status == 503: raise
                    self.sessions.pop(session_cookie)
                    return None
            return s["person"], s["tokens"]["access_token"]

    def end(self, session_cookie):
        """-> address that also signs the person out of Keycloak. Delete session_cookie as well."""
        s = self.sessions.pop(session_cookie) if session_cookie else None
        if not s: return "/"
        q = {"id_token_hint": s["tokens"]["id_token"], "post_logout_redirect_uri": self.origin + "/"}
        return f"{named(self.tenants[s['person'].tenant])}/protocol/openid-connect/logout?{urllib.parse.urlencode(q)}"
