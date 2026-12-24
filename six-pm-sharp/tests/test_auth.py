import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from dataclasses import replace
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs

from service import settings
from service.hcm_auth import Sessions, SignInFailed, hcm_login, hcm_user
from service.server import build

GOOD = ("made-up-supervisor", "made-up-pass")
FAKE = "-".join(("made", "up", "token"))  # a made-up value for the stand-in HCM, not a credential
TOKEN, UID, OTHER = "0a0a0a0a-0000-4000-8000-000000000001", "0b0b0b0b-0000-4000-8000-000000000002", "0c0c0c0c-0000-4000-8000-000000000003"


class FakeHcm(BaseHTTPRequestHandler):
    """Answers like HCM's sign-in: a token and the user for the right login, 400 with a made-up 'token' in the error otherwise."""
    seen = []

    def do_POST(self):
        if self.path == "/user/_search":
            ask = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            ok = ask["RequestInfo"]["authToken"] == TOKEN
            users = [dict(uuid=UID, name="Made-up Supervisor", mobileNumber="0000000000", roles=[dict(code="EMPLOYEE")])] if ask["uuid"] == [UID] else []
            data = json.dumps(dict(user=users) if ok else dict(Errors=[dict(code="InvalidAccessTokenException")])).encode()
            self.send_response(200 if ok else 401)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            return self.wfile.write(data)
        form = {k: v[0] for k, v in parse_qs(self.rfile.read(int(self.headers["Content-Length"])).decode()).items()}
        FakeHcm.seen.append((self.path, form, self.headers.get("Authorization", "")))
        ok = (form.get("username"), form.get("password")) == GOOD
        body = dict(access_token=FAKE, UserRequest=dict(uuid="u-1", name="Made-up Supervisor", userName=GOOD[0],
                    roles=[dict(code="HEALTH_FACILITY_SUPERVISOR"), dict(code="EMPLOYEE")])) if ok else dict(error="invalid_grant " + FAKE)
        data = json.dumps(body).encode()
        self.send_response(200 if ok else 400)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *a):
        pass


class Base(unittest.TestCase):
    def setUp(self):
        FakeHcm.seen = []
        self.hcm = ThreadingHTTPServer(("127.0.0.1", 0), FakeHcm)
        threading.Thread(target=self.hcm.serve_forever, daemon=True).start()
        self.hcm_url = "http://127.0.0.1:%d" % self.hcm.server_address[1]

    def tearDown(self):
        self.hcm.shutdown()
        self.hcm.server_close()


class HcmLoginTest(Base):
    def test_a_good_login_gives_id_name_and_roles_only(self):
        user = hcm_login(self.hcm_url, "kb", *GOOD)
        self.assertEqual(user, dict(id="u-1", name="Made-up Supervisor", roles=["EMPLOYEE", "HEALTH_FACILITY_SUPERVISOR"]))
        path, form, auth = FakeHcm.seen[0]
        self.assertEqual((path, form["tenantId"], form["userType"], form["grant_type"]), ("/user/oauth/token", "kb", "EMPLOYEE", "password"))
        self.assertTrue(auth.startswith("Basic "))

    def test_a_bad_login_is_refused_without_repeating_what_hcm_said(self):
        with self.assertRaises(SignInFailed) as e:
            hcm_login(self.hcm_url, "kb", GOOD[0], "wrong")
        self.assertNotIn("made-up-token", str(e.exception))

    def test_a_console_token_is_checked_with_hcm(self):
        self.assertEqual(hcm_user(self.hcm_url, "kb", TOKEN, UID), dict(id=UID, name="Made-up Supervisor", roles=["EMPLOYEE"]))
        for token, user in ((OTHER, UID), (TOKEN, OTHER)):  # a token HCM refuses; a user HCM does not have
            with self.assertRaises(SignInFailed):
                hcm_user(self.hcm_url, "kb", token, user)

    def test_hcm_down_or_a_bad_address(self):
        for url in ("http://127.0.0.1:1", "file:///etc/passwd"):
            with self.assertRaises(SignInFailed):
                hcm_login(url, "kb", *GOOD, timeout=2)


class SessionsTest(unittest.TestCase):
    def sessions(self, **kw):
        self.clock = [1000.0]
        return Sessions(login=lambda *a: dict(id="u-1", name="S", roles=["EMPLOYEE"]), now=lambda: self.clock[0], **kw)

    def test_session_ends_after_its_hours_and_on_sign_out(self):
        s = self.sessions()
        token, _ = s.sign_in("http://hcm", "kb", "a", "b")
        self.assertEqual(s.user(token)["id"], "u-1")
        self.assertIsNone(s.user("something-else"))
        self.clock[0] += 11 * 3600
        self.assertIsNone(s.user(token))
        token, _ = s.sign_in("http://hcm", "kb", "a", "b")
        s.sign_out(token)
        self.assertIsNone(s.user(token))

    def test_old_sessions_and_attempts_are_forgotten(self):
        s = self.sessions()
        for n in range(3):
            s.sign_in("http://hcm", "kb", "a", "b", address="10.0.0.%d" % n)
        self.clock[0] += 11 * 3600
        s.sign_in("http://hcm", "kb", "a", "b", address="10.0.0.9")
        self.assertEqual((len(s._by_token), list(s._tries)), (1, ["10.0.0.9"]))

    def test_role_list_and_attempt_limit(self):
        with self.assertRaises(SignInFailed):
            self.sessions(allowed_roles=["HEALTH_FACILITY_SUPERVISOR"]).sign_in("http://hcm", "kb", "a", "b")
        s = self.sessions()
        with self.assertRaises(SignInFailed):
            s.sign_in("http://hcm", "kb", "", "b")
        for _ in range(5):
            s.sign_in("http://hcm", "kb", "a", "b", address="1.2.3.4")
        with self.assertRaises(SignInFailed) as e:
            s.sign_in("http://hcm", "kb", "a", "b", address="1.2.3.4")
        self.assertIn("Too many", str(e.exception))
        self.clock[0] += 61
        s.sign_in("http://hcm", "kb", "a", "b", address="1.2.3.4")


class ApiSignInTest(Base):
    def setUp(self):
        super().setUp()
        self.dir = tempfile.TemporaryDirectory()
        cfg = replace(settings.load({}), host="127.0.0.1", port=0, store_path=Path(self.dir.name) / "s.sqlite",
                      hcm_url=self.hcm_url, require_login=True, hcm_console_url="https://example.org/console/")
        self.server = build(cfg)
        self.base = "http://127.0.0.1:%d" % self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.dir.cleanup()
        super().tearDown()

    def call(self, method, path, body=None, cookie=""):
        req = urllib.request.Request(self.base + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                                     headers={"Content-Type": "application/json", "Cookie": cookie})
        try:
            with urllib.request.urlopen(req) as r:  # noqa: S310
                return r.status, json.loads(r.read()), r.headers.get("Set-Cookie", "")
        except urllib.error.HTTPError as e:
            with e:
                return e.code, json.loads(e.read()), ""

    def test_the_day_needs_a_sign_in_and_records_who_decided(self):
        status, body, _ = self.call("GET", "/api/days/2")
        self.assertEqual((status, body.get("sign_in")), (401, True))
        self.assertEqual(self.call("GET", "/health")[0], 200)  # the platform's health check stays open
        status, s, _ = self.call("GET", "/api/session")
        self.assertEqual((status, s["required"], s["available"], s["signed_in"], s["hcm_console"]), (200, True, True, False, "https://example.org/console/"))

        status, body, _ = self.call("POST", "/api/session", dict(username=GOOD[0], password="wrong"))
        self.assertEqual(status, 401)
        status, body, set_cookie = self.call("POST", "/api/session", dict(username=GOOD[0], password=GOOD[1]))
        self.assertEqual((status, body["signed_in"], body["name"]), (200, True, "Made-up Supervisor"))
        self.assertIn("HttpOnly", set_cookie)
        self.assertNotIn(GOOD[1], json.dumps(body))
        cookie = set_cookie.split(";")[0]

        status, day, _ = self.call("GET", "/api/days/2", cookie=cookie)
        self.assertEqual(status, 200)
        key = day["recommendations"][0]["key"]
        status, day, _ = self.call("POST", "/api/days/2/decisions", dict(key=key, action=0), cookie=cookie)
        self.assertEqual(day["recommendations"][0]["decision"]["by"], "u-1")

        self.assertEqual(self.call("DELETE", "/api/session", cookie=cookie)[1]["signed_in"], False)
        self.assertEqual(self.call("POST", "/api/session", dict(token=OTHER, user=UID))[0], 401)
        self.assertEqual(self.call("POST", "/api/session", dict(token=TOKEN))[0], 401)
        status, body, set_cookie = self.call("POST", "/api/session", dict(token=TOKEN, user=UID))
        self.assertEqual((status, body["name"]), (200, "Made-up Supervisor"))
        self.assertEqual(self.call("GET", "/api/days/2", cookie=set_cookie.split(";")[0])[0], 200)
        self.call("DELETE", "/api/session", cookie=set_cookie.split(";")[0])
        self.assertEqual(self.call("GET", "/api/days/2", cookie=cookie)[0], 401)
