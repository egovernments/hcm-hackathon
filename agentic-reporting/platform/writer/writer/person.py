"""Who a document is for, and who makes it. Figures are asked for as the reader, so a document can't hold what its reader may not see.
Who someone is comes from platform/identity (a checked sign-in, or a demo person); what they may see is decided by the data service."""
import json, os, sys
from dataclasses import asdict, dataclass, field
from pathlib import Path

PLATFORM = Path(__file__).resolve().parents[2]
IDENTITY = Path(os.environ.get("WRITER_IDENTITY", PLATFORM / "identity"))       # its library, its trusted sign-ins and this tool's client file
TENANT = os.environ.get("WRITER_TENANT", "HCMDEMO")                              # one writer serves one tenant: its saved reports are that tenant's
PEOPLE = Path(os.environ.get("WRITER_PEOPLE", IDENTITY / f"tenants/{TENANT}.json"))
SIGN_IN = os.environ.get("WRITER_SIGN_IN", "demo")                               # "token": only a checked sign-in counts, and demo headers and the demo cookie mean nothing
if SIGN_IN not in ("demo", "token"):
    raise SystemExit("WRITER_SIGN_IN must be demo or token.")
ROLES = ("national", "state", "district", "supervisor", "partner", "analyst")


class Unknown(Exception):
    """Nobody we know, or nobody who may see figures."""
    def __init__(self, why, code=401):
        super().__init__(why)
        self.code = code
        self.who = None          # someone known to the sign-in, but not let in here


@dataclass(frozen=True)
class Person:
    username: str
    role: str
    name: str = ""
    areas: tuple = ("*",)
    id: str | None = field(default=None, repr=False, compare=False)          # the sign-in's own id, for the access log; None for a made-up role
    tenant: str | None = field(default=None, repr=False, compare=False)
    token: str | None = field(default=None, repr=False, compare=False)       # kept in memory only, never written down

    @property
    def limits(self):
        """{} for everywhere, else the one place that holds everything this person may see."""
        if "*" in self.areas:
            return {}
        if len(self.areas) != 1:
            raise Unknown("This person covers several places. The writer can only make a report for one place yet.", 403)
        return dict(zip(("state", "lga", "ward"), self.areas[0].split("/")))

    def covers(self, other):
        return "*" in self.areas or all(any(b == a or b.startswith(a + "/") for a in self.areas) for b in other.areas)

    def may_write_for(self, other):
        """Nobody can make or open a document that holds more than they may see themselves."""
        return self.username == other.username or self.role in ("national", "state", "analyst") and self.covers(other) and not (self.role == "analyst" and other.role == "partner")

    def saved(self):
        d = asdict(self)
        for k in ("token", "id", "tenant"):
            d.pop(k)
        return d


def demo(role, username=None):
    """A made-up person. Roles sent this way are a stand-in for signing in, not security."""
    if SIGN_IN == "token":
        raise Unknown("Sign in first.")
    return known(role, username)


def known(role, username):
    """Someone in the list of made-up people."""
    role, username = (role or "").strip().lower(), (username or role or "").strip()
    if role not in ROLES:
        raise Unknown("Say who is asking, with a role we know.")
    p = next((p for p in json.loads(PEOPLE.read_text())["people"] if p["username"] == username), None)
    if p is None or p["roles"] != [role]:
        raise Unknown("That demo person does not exist in this role.")
    if not p.get("areas") or not p.get("campaigns"):
        raise Unknown("This person has no place or no campaign to see.")
    return Person(username, role, p.get("name") or username, tuple(p["areas"]))


def everyone():
    out = []
    for p in json.loads(PEOPLE.read_text())["people"]:
        try:
            out.append(known(p["roles"][0] if len(p["roles"]) == 1 else "", p["username"]))
        except Unknown:
            continue
    return out


_library = _verify = _sign_in = None


def library():
    """platform/identity's own file, read once: a new version of it, or of issuers.json, needs a restart."""
    global _library
    if _library is None:
        sys.path.insert(0, str(IDENTITY / "lib/python"))
        try:
            import hcm_identity
        finally:
            sys.path.pop(0)
        _library = hcm_identity
    return _library


def person_of(p, token):
    if p.tenant != TENANT:
        e = Unknown("This sign-in belongs to another organisation.", 403)
        e.who = Person(p.username, "", id=p.sub, tenant=p.tenant)
        raise e
    if len(p.roles) != 1 or p.roles[0] not in ROLES or not p.areas or not p.campaigns:
        raise Unknown("This sign-in has no single role, place and campaign.")
    return Person(p.username, p.roles[0], p.name, p.areas, p.sub, p.tenant, token)


def signed_in(authorization):
    """A checked Keycloak token. If it doesn't hold, that is the end of it: never a demo person instead."""
    global _verify
    h = library()
    try:
        _verify = _verify or h.Verifier(h.trusted(), audience="writer")
        token = h.bearer(authorization)
        p = _verify(token)
    except h.SignInError as e:
        raise Unknown(e.message, e.status) from None
    return person_of(p, token)


def browser(address=None):
    """The browser's own sign-in, only with WRITER_SIGN_IN=token. `address` is what people type, so Keycloak can send them back."""
    global _sign_in
    if _sign_in is None:
        h = library()
        _sign_in = h.SignIn(h.load("writer"), address)
    return _sign_in


def from_cookie(cookies, method, origin):
    """Who this browser signed in as."""
    s, h = browser(), library()
    try:
        got = s.access(None, cookies.get(s.session_cookie), method, origin)
    except h.SignInError as e:
        raise Unknown(e.message, e.status) from None
    if not got:
        raise Unknown("Sign in first.")
    return person_of(*got)
