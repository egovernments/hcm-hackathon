"""The only door to the data: the protected data service (platform/access/data-service). Every question is asked as the person the file is for,
and no answer is ever used for someone else."""
import base64, hashlib, json, re, threading, time, urllib.error, urllib.parse, urllib.request

from . import policy, silent

_cache: dict = {}
_cache_lock = threading.Lock()
CACHE_SECONDS = 20


MEASURES = 11  # the most extra measures one question may have


def split(q):
    """A question with too many measures, as several with the same rows."""
    ms = q.get("measures") or []
    return [q] if len(ms) <= MEASURES else [{**q, "measures": ms[i:i + MEASURES]} for i in range(0, len(ms), MEASURES)]


def join(answers):
    """The answers to split(), put together again by their rows."""
    first = answers[0]
    key = lambda r: json.dumps([v for k, v in r.items() if k not in ("value", "count", "values", "previous", "change")])
    more = [{key(r): r.get("values") or {} for r in a["data"]["rows"]} for a in answers[1:]]
    for r in first["data"]["rows"]:
        for m in more:
            if key(r) not in m:
                raise Unavailable("the data changed while it was being read")
            r["values"] = {**(r.get("values") or {}), **m[key(r)]}
    return first


class Refused(Exception):
    """The data service will not answer this query, with its reason."""


class NotAsked(Refused):
    """Only noted down for later: there is no answer yet, and no need to ask another way."""


class Unavailable(Exception):
    """The data service did not answer."""


class Denied(Exception):
    """The data service does not know this person, or shows them nothing."""

    def __init__(self, status, words):
        super().__init__(words)
        self.status = status


class Person:
    """Who a file is for. A sign-in token is passed on as it came; without one, the demo role and person."""

    def __init__(self, token=None, role=None, name=None):
        self.signed_in = token is not None
        self.scheduled = self.signed_in and token.startswith("Acting ")  # a short ticket for a scheduled run (platform/access/data-service)
        self.headers = {"Authorization": token} if self.signed_in else {"X-Demo-Role": role, "X-Demo-Person": name}
        self.key = hashlib.sha256(json.dumps(self.headers, sort_keys=True).encode()).hexdigest()
        self.role = role
        self.accepted = False  # until the data service has answered this person
        self.id = f"demo.{name or role}"
        if self.signed_in:
            self.id = "unknown"
            # Read, not trusted: the data service checks the token itself, and refuses everything if it does not hold.
            try:
                p = token.split()[1].split(".")[1]
                said = json.loads(base64.urlsafe_b64decode(p + "=" * (-len(p) % 4)))
                has = [said.get("role")] if self.scheduled else (said.get("realm_access") or {}).get("roles") or []
                self.id = str(said.get("sub") if self.scheduled else f"{said.get('tenant')}.{said.get('preferred_username')}")
            except Exception:
                has = []
            ours = [r for r in policy.ROLES if r in has]
            self.role = ours[0] if len(ours) == 1 else None

    def noted(self):
        """For the log of who opened what. The token is only read here, so the name in it counts once the data service has accepted it."""
        return re.sub(r"[^\w.@-]", "_", self.id)[:120] + ("" if self.accepted or not self.signed_in else "(unconfirmed)")


class Lens:
    def __init__(self, who, deadline, base=None):
        self.base = (base or policy.LENS) + "/api"
        self.who = Person(role=who, name=who) if isinstance(who, str) else who
        self.deadline = deadline
        self.asks = policy.PACK

    def for_partners(self):
        """From here on every number comes as a partner gets it, whoever asks. One number from the ordinary address beside them could give a
        left-out one away. A partner's own questions are answered that way at the ordinary address already."""
        if self.who.role != "partner" and self.asks != policy.PARTNER_PACK:
            self.asks = policy.PARTNER_PACK
            for x in ("_pack", "_yaml", "_needs", "_held"):
                self.__dict__.pop(x, None)

    def _open(self, url, limit, body=None):
        wait, again, began = 0.2, True, time.monotonic()
        while True:
            try:
                return self._once(url, limit, body)
            except urllib.error.HTTPError as e:
                if e.code in (401, 403):
                    try:
                        words = str(json.loads(e.read(4000)).get("error") or "")[:300]
                    except Exception:
                        words = ""
                    raise Denied(e.code, words or "The data service did not accept this person.") from e
                if e.code in (500, 502, 504) and again and self.deadline - time.monotonic() > 2:
                    again = False
                    time.sleep(wait)
                    continue
                # 503 for some seconds after the access rules change. It is waited for: there is no other place to ask.
                if e.code not in (429, 503) or self.deadline - time.monotonic() < wait + 1:
                    raise
            except OSError as e:
                if isinstance(getattr(e, "reason", e), ConnectionRefusedError) and time.monotonic() - began < 20 and self.deadline - time.monotonic() > 3:
                    time.sleep(1)  # it is being restarted, which takes some seconds
                    continue
                # A dropped connection is tried once more; a question that took too long is not.
                if isinstance(e, TimeoutError) or isinstance(getattr(e, "reason", None), TimeoutError) or not again or self.deadline - time.monotonic() < 2:
                    raise
                again = False
            time.sleep(wait)
            wait = min(wait * 1.6, 2)

    def _once(self, url, limit, body):
        left = self.deadline - time.monotonic()
        if left <= 0:
            raise Unavailable("the report took too long to read from the data service")
        req = urllib.request.Request(url, data=body, headers={**self.who.headers, "User-Agent": "hack-export", "X-App": "export", **({"Content-Type": "application/json"} if body else {})})
        with urllib.request.urlopen(req, timeout=min(30, max(1, left))) as r:
            got = r.read(limit + 1)
        self.who.accepted = True
        if len(got) > limit:
            raise Refused("this section returns too much data for one file; narrow its filters or dates")
        return got

    def _json(self, path, limit=8_000_000):
        try:
            return json.loads(self._open(self.base + path, limit))
        except (urllib.error.URLError, TimeoutError, OSError, ValueError) as e:
            raise Unavailable(f"the data service did not answer ({type(e).__name__})") from e

    def pack(self):
        if not hasattr(self, "_pack"):
            try:
                got = self._json(f"/{self.asks}")
            except Unavailable as e:
                if self.asks == policy.PARTNER_PACK and getattr(e.__cause__, "code", None) == 404:
                    raise Denied(403, policy.NOT_FOR_YOU) from e
                raise
            if self.asks == policy.PARTNER_PACK and got.get("pack") != policy.PARTNER_PACK:
                raise Unavailable("the data service did not answer as for a partner")
            self._pack = got  # kept only when it is the right one
        return self._pack

    def pack_yaml(self):
        if not hasattr(self, "_yaml"):
            try:
                self._yaml = self._json(f"/{self.asks}/pack")["yaml"]
            except Denied:
                self._yaml = ""  # most people are not shown the full definitions: config.json has the few this service needs
        return self._yaml

    def explain(self, query):
        try:
            return self._json(f"/{self.asks}/explain?" + urllib.parse.urlencode({"q": json.dumps(query)}))
        except Unavailable as e:
            if isinstance(e.__cause__, urllib.error.HTTPError) and e.__cause__.code < 500:
                return {}  # it will not say; that is an answer
            raise

    def store(self, key, r, size):
        with _cache_lock:
            now = time.monotonic()
            for k in [k for k, v in _cache.items() if now - v[0] > CACHE_SECONDS]:
                del _cache[k]
            if size < 2_000_000 and len(_cache) < 400:
                _cache[key] = (now, json.dumps(r))

    def needs(self):
        if not hasattr(self, "_needs"):
            p = self.pack()
            self._needs, self._held = silent.needs(p["catalogue"]["measures"]), "partner" in str(p.get("pack"))
        return self._needs

    def ahead(self, queries, now):
        """Asks many questions in one request, so each finds its answer waiting. On a busy machine that is several times faster than one at a time.
        Anything that goes wrong here is left for ask(), which says why."""
        todo = {}
        for q in [x for q in queries for x in split(silent.asking(q, self.needs())[0])]:
            key = (self.base, self.asks, self.who.key, json.dumps(q, sort_keys=True), now)
            with _cache_lock:
                hit = _cache.get(key)
            if not (hit and time.monotonic() - hit[0] < CACHE_SECONDS):
                todo[key] = q
        keys = list(todo)
        for at in range(0, len(keys), 20):
            part = keys[at:at + 20]
            try:
                raw = self._open(f"{self.base}/{self.asks}/query", policy.config()["limits"]["fetch_mb"] * 1_000_000, json.dumps({"now": now, "queries": {f"q{i}": todo[k] for i, k in enumerate(part)}}).encode())
                got = json.loads(raw)["results"]
            except (Refused, Unavailable, OSError, ValueError, KeyError):
                return
            for i, k in enumerate(part):
                r = got.get(f"q{i}")
                if isinstance(r, dict) and r.get("ok"):
                    self.store(k, r, len(json.dumps(r)))

    def ask(self, query, now):
        """One question to POST /query: {data, describes}. The answer is JSON with numbers as numbers."""
        need = self.needs()
        q, added = silent.asking(query, need)
        got = [self._ask(x, now) for x in split(q)]
        r = join(got) if len(got) > 1 else got[0]
        silent.mark(query, added, need, r["data"], self._held)
        if added:
            r["describes"] = ""  # it would tell of a question nobody asked
        return r

    def _ask(self, query, now):
        key = (self.base, self.asks, self.who.key, json.dumps(query, sort_keys=True), now)
        with _cache_lock:
            hit = _cache.get(key)
            if hit and time.monotonic() - hit[0] < CACHE_SECONDS:
                return json.loads(hit[1])
        body = json.dumps({"now": now, "queries": {"q": query}}).encode()
        try:
            raw = self._open(f"{self.base}/{self.asks}/query", policy.config()["limits"]["fetch_mb"] * 1_000_000, body)
            r = json.loads(raw)["results"]["q"]
        except urllib.error.HTTPError as e:
            if e.code in (400, 413):
                raise Refused(f"the data service could not read this question ({e.code})") from e
            raise Unavailable(f"the data service failed ({e.code})") from e
        except (urllib.error.URLError, TimeoutError, OSError, ValueError, KeyError) as e:
            raise Unavailable(f"the data service did not answer ({type(e).__name__})") from e
        if not r.get("ok"):
            if r.get("kind") == "refused" or r.get("code") == "ONE_VISIT":  # an answer, not a failure: asking again would change nothing
                raise Refused(r.get("error") or "the data service refused this question")
            raise Unavailable(r.get("error") or "the data service did not answer")
        self.store(key, r, len(raw))
        return r


class Listing:
    """Stands in for the data service to find out what a report will ask, without asking it."""

    def __init__(self, lens, pack, pack_yaml):
        self.lens, self._pack, self._yaml, self.asked = lens, pack, pack_yaml, []

    def pack(self):
        return self._pack

    def pack_yaml(self):
        return self._yaml

    def explain(self, query):
        return {}

    def ask(self, query, now):
        if query.get("dimension") == "campaign" and query.get("measure") == "records":
            return self.lens.ask(query, now)  # the list of campaigns decides what else is asked
        self.asked.append((json.loads(json.dumps(query)), now))
        raise NotAsked("not asked yet")
