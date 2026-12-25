"""Forged, expired and misdirected tokens against a small key server, then the same library against the running Keycloak.
    .venv/bin/python -m unittest discover -s test"""
import os
import base64, hashlib, hmac, http.cookiejar, http.server, json, re, subprocess, sys, threading, time, unittest, urllib.parse, urllib.request
from pathlib import Path

import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

sys.path.insert(0, str(Path(__file__).parents[1]))
from hcm_identity import SignIn, SignInError, Verifier, bearer, load, trusted

b64 = lambda b: base64.urlsafe_b64encode(b if isinstance(b, bytes) else json.dumps(b).encode()).rstrip(b"=").decode()


class Key:
    def __init__(self, kid):
        self.kid, self.k = kid, rsa.generate_private_key(65537, 2048)
        self.jwk = {**json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(self.k.public_key())), "kid": kid, "alg": "RS256", "use": "sig"}


ONE, TWO, OTHER, STRANGER = (Key(k) for k in ("one", "two", "other", "stranger"))
PUBLISHED, HITS = {"HCMDEMO": [ONE.jwk], "HCMOTHER": [OTHER.jwk]}, []
AWAY = threading.Event()  # set: the key server answers with an error, as when Keycloak is starting


class Keys(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        HITS.append(self.path)
        if AWAY.is_set(): return self.send_error(503)
        self.send_response(200); self.end_headers()
        self.wfile.write(json.dumps({"keys": PUBLISHED.get(self.path.split("/")[2], [])}).encode())
    def log_message(self, *a): pass


class Tokens(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Keys)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.at = f"http://127.0.0.1:{cls.server.server_port}/realms/"
        cls.issuers = [{"tenant": t, "dataTenant": d, "label": t, "issuer": cls.at + t} for t, d in (("HCMDEMO", "ng.state"), ("HCMOTHER", "xx.other"))]
        cls.verify = Verifier(cls.issuers, "share", key_cooldown=0)

    @classmethod
    def tearDownClass(cls): cls.server.shutdown(); cls.server.server_close()

    def claims(self, **extra):
        now = int(time.time())
        c = {"sub": "s-1", "typ": "Bearer", "aud": ["share"], "preferred_username": "district", "tenant": "HCMDEMO", "realm_access": {"roles": ["district", "offline_access"]}, "areas": ["Zemebodor/Belepim"], "campaigns": ["*"], "iss": self.at + "HCMDEMO", "iat": now, "exp": now + 600, **extra}
        return {k: v for k, v in c.items() if v is not None}

    def sign(self, key=ONE, kid=None, **extra): return jwt.encode(self.claims(**extra), key.k, "RS256", {"kid": kid or key.kid})

    def refused(self, token, code):
        with self.assertRaises(SignInError) as e: self.verify(token)
        self.assertEqual(e.exception.code, code)

    def test_good(self):
        p = self.verify(self.sign())
        self.assertEqual((p.id, p.dataTenant, p.roles, p.areas, p.campaigns), ("HCMDEMO.district", "ng.state", ("district",), ("Zemebodor/Belepim",), ("*",)))

    def test_missing_means_none(self):
        p = self.verify(self.sign(areas=None, campaigns=None, realm_access=None))
        self.assertEqual((p.roles, p.areas, p.campaigns), ((), (), ()))

    def test_forged(self):
        self.refused(self.sign(STRANGER, kid="one"), "NOT_VALID")
        h, _, s = self.sign().split(".")
        self.refused(f"{h}.{b64(self.claims(realm_access={'roles': ['national']}))}.{s}", "NOT_VALID")
        self.refused(f"{b64({'alg': 'none'})}.{b64(self.claims())}.", "NOT_VALID")
        body = f"{b64({'alg': 'HS256', 'kid': 'one'})}.{b64(self.claims())}"
        pem = ONE.k.public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo)
        self.refused(f"{body}.{b64(hmac.new(pem, body.encode(), hashlib.sha256).digest())}", "NOT_VALID")

    def test_time(self):
        now = int(time.time())
        self.refused(self.sign(iat=now - 700, exp=now - 100), "EXPIRED")
        self.refused(self.sign(iat=now - 3600, exp=now + 3600), "EXPIRED")
        self.refused(self.sign(nbf=now + 300), "NOT_VALID")
        self.refused(self.sign(exp=None), "NOT_VALID")

    def test_audience_and_kind(self):
        self.refused(self.sign(aud="superset"), "WRONG_AUDIENCE")
        self.refused(self.sign(aud=None), "WRONG_AUDIENCE")
        self.refused(self.sign(typ="ID"), "NOT_VALID")

    def test_tenants(self):
        before = len(HITS)
        self.refused(self.sign(STRANGER, iss=self.at + "NOWHERE"), "UNKNOWN_ISSUER")
        self.assertEqual(len(HITS), before, "an unknown issuer must not be asked for keys")
        self.refused(self.sign(tenant="HCMOTHER"), "TENANT_MISMATCH")
        self.refused(self.sign(tenant=None), "TENANT_MISMATCH")
        self.refused(self.sign(OTHER, iss=self.at + "HCMOTHER"), "TENANT_MISMATCH")
        self.refused(self.sign(OTHER), "NOT_VALID")
        self.assertEqual(self.verify(self.sign(OTHER, iss=self.at + "HCMOTHER", tenant="HCMOTHER")).dataTenant, "xx.other")

    def test_rotation(self):
        v = Verifier(self.issuers, "share", key_cooldown=0)
        v(self.sign())
        PUBLISHED["HCMDEMO"] = [TWO.jwk]
        try:
            v(self.sign(TWO))
            with self.assertRaises(SignInError): v(self.sign(ONE))  # the old key is gone from Keycloak, so it is gone here
        finally: PUBLISHED["HCMDEMO"] = [ONE.jwk]
        slow, before = Verifier(self.issuers, "share"), len(HITS)
        for _ in range(5):
            with self.assertRaises(SignInError): slow(self.sign(STRANGER))
        self.assertEqual(len(HITS), before + 1, "made-up key ids must not make us hammer Keycloak")

    def test_keycloak_away(self):
        """While Keycloak can't be reached, made-up key ids must not make us ask again and again, and whoever has a good token still gets in."""
        v, good = Verifier(self.issuers, "share"), self.sign()
        v(good); keys = v.known[self.issuers[0]["issuer"]][1]
        AWAY.set()
        try:
            for later, asked in ((31, 1), (31, 1), (5, 0)):  # one question for each 30 seconds, whether or not it is answered
                keys.at -= later; keys.tried -= later; before = len(HITS)
                for i in range(5):
                    with self.assertRaises(SignInError) as e: v(self.sign(STRANGER, kid=f"made-up-{i}"))
                    self.assertEqual(e.exception.code, "NOT_VALID")
                self.assertEqual(len(HITS), before + asked)
                self.assertEqual(v(good).tenant, "HCMDEMO")
            new, before = Verifier(self.issuers, "share"), len(HITS)  # one that has no keys yet
            for _ in range(5):
                with self.assertRaises(SignInError) as e: new(good)
                self.assertEqual((e.exception.code, e.exception.status), ("KEYS_UNAVAILABLE", 503))
            self.assertEqual(len(HITS), before + 1)
        finally: AWAY.clear()
        new.known[self.issuers[0]["issuer"]][1].tried -= 6  # nobody can sign in without keys, so it asks again after 5 seconds, not 30
        self.assertEqual(new(good).tenant, "HCMDEMO")

    def test_slow_keys(self):
        """A good token doesn't wait while somebody else's made-up key id makes us ask Keycloak."""
        v, good = Verifier(self.issuers, "share"), self.sign(); v(good); keys = v.known[self.issuers[0]["issuer"]][1]
        with keys.lock:
            t = threading.Thread(target=v, args=(good,), daemon=True); t.start(); t.join(2); self.assertFalse(t.is_alive(), "it waits")

    def test_two_names(self):
        """A change of address: one Keycloak under two names, with one set of keys."""
        PUBLISHED["HCMDEMO"] = [ONE.jwk]
        new = "https://signin.example/realms/"
        v = Verifier([{**i, "privateUrl": i["issuer"], "alsoIssuer": [new + i["tenant"]]} for i in self.issuers], "share", key_cooldown=0)
        for iss in (self.issuers[0]["issuer"], new + "HCMDEMO"): self.assertEqual(v(self.sign(iss=iss)).tenant, "HCMDEMO")
        for code, token in (("UNKNOWN_ISSUER", self.sign(iss="https://signin.example.org/realms/HCMDEMO")), ("NOT_VALID", self.sign(OTHER, iss=new + "HCMDEMO")), ("TENANT_MISMATCH", self.sign(OTHER, iss=new + "HCMOTHER"))):
            with self.assertRaises(SignInError) as e: v(token)
            self.assertEqual(e.exception.code, code)
        with self.assertRaises(ValueError): Verifier([{**self.issuers[0], "alsoIssuer": [new + "HCMDEMO"]}], "share")

    def test_rubbish(self):
        for t in ("", "x", "a.b.c", None): self.refused(t, "NOT_A_TOKEN")
        h, p, s = self.sign().split(".")
        for n in (900, 3000, 20_000, 200_000):  # nested so deep that Python's JSON gives up with an error of its own
            deep = b"[" * n + b"]" * n
            head, body = b64(b'{"a":' + deep + b"}"), b64(b'{"iss":' + deep + b"}")
            for t in (f"{h}.{b64(deep)}.{s}", f"{head}.{p}.{s}", f"{h}.{body}.{s}"):
                with self.subTest(n), self.assertRaises(SignInError) as e: self.verify(t)
                self.assertEqual(e.exception.status, 401)
        self.assertIsNone(bearer(None))
        with self.assertRaises(SignInError): bearer("Basic eA==")

    def test_next(self):
        s = SignIn({"client": "share", "issuers": [{**self.issuers[0], "clientSecret": "x"}]}, "http://a.example:1")
        for bad in ("//evil.example", "https://evil.example/", "/\\evil.example", "http://a.example:2/"): self.assertEqual(s._next(bad), "/", bad)
        self.assertEqual(s._next("/r/1?x=2"), "/r/1?x=2")


identity = lambda *a: subprocess.run([str(Path(__file__).parents[3] / "identity"), *a], check=True, capture_output=True, text=True).stdout.strip()


class Stop(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None if ":8520/" not in newurl else super().redirect_request(req, fp, code, msg, headers, newurl)


def keycloak_form(url, user, password):
    """Sign in through Keycloak's page; returns the callback's parameters."""
    b = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()), Stop)
    action = re.search(r'action="([^"]+)"', b.open(url).read().decode())[1].replace("&amp;", "&")
    try: b.open(action, urllib.parse.urlencode({"username": user, "password": password}).encode())
    except urllib.error.HTTPError as e: return dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(e.headers["Location"]).query))
    raise AssertionError("Keycloak did not send the browser back")


class Live(unittest.TestCase):
    def test_whole_sign_in(self):
        s = SignIn(load("writer"), os.environ.get("WRITER_URL", "http://127.0.0.1:8527"))
        url, cookie = s.begin("HCMDEMO", "/r/1")
        q = keycloak_form(url, "supervisor", identity("password", "HCMDEMO", "supervisor"))
        with self.assertRaises(SignInError): s.finish(q, "someone else's cookie")
        next_, session = s.finish(q, cookie)
        person, token = s.access(session_cookie=session)
        self.assertEqual((next_, person.id, person.areas), ("/r/1", "HCMDEMO.supervisor", ("Zemebodor/Belepim/Triavizu",)))
        with self.assertRaises(SignInError): s.finish(q, cookie)  # an answer works once
        with self.assertRaises(SignInError): s.access(session_cookie=session, method="POST", origin="http://evil.example")
        self.assertEqual(Verifier(trusted(), "bridge")(token).id, person.id)       # passes on to the bridge
        with self.assertRaises(SignInError): Verifier(trusted(), "superset")(token)  # but not to Superset
        s.sessions.get(session)["person"] = type(person)(**{**person.dict(), "expiresAt": 0})
        self.assertNotEqual(s.access(session_cookie=session)[1], token, "renewed")
        with self.assertRaises(urllib.error.HTTPError) as sent: urllib.request.build_opener(Stop).open(s.end(session))
        self.assertEqual(sent.exception.headers["Location"], os.environ.get("WRITER_URL", "http://127.0.0.1:8527") + "/", "signed out, and back to the app")
        self.assertIsNone(s.access(session_cookie=session))


if __name__ == "__main__": unittest.main()
