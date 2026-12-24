"""Sign-in protection and session lifecycle: rate limiting, expiry, logout, switching users."""
import time

import pytest
from fastapi.testclient import TestClient

from app import auth
from app import config as C


class FakeClock:
    def __init__(self):
        self.t = time.time()

    def __call__(self):
        return self.t

    def advance(self, seconds):
        self.t += seconds


@pytest.fixture()
def env(monkeypatch):
    from app import main
    if main.db.one("SELECT COUNT(*) n FROM users")["n"] == 0:
        main.replay.reset()
    clock = FakeClock()
    monkeypatch.setattr(auth, "clock", clock)
    monkeypatch.setattr(C, "LOGIN_MAX_FAILURES", 3)
    monkeypatch.setattr(C, "LOGIN_USER_MAX_FAILURES", 6)
    monkeypatch.setattr(C, "LOGIN_WINDOW_SECONDS", 300)
    monkeypatch.setattr(C, "SESSION_TTL_SECONDS", 600)
    monkeypatch.setattr(C, "TRUST_PROXY", False)
    auth.limiter.reset()
    yield TestClient(main.app), clock
    auth.limiter.reset()


def login(c, user="S-1", pin=None, headers=None):
    return c.post("/api/login", json={"user_id": user, "pin": C.DEMO_PIN if pin is None else pin}, headers=headers or {})


def hdr(r):
    return {"X-Token": r.json()["token"]}


# ---------------------------------------------------------------- rate limiting
def test_repeated_wrong_pins_lock_the_account_even_for_the_right_pin(env):
    c, clock = env
    for _ in range(3):
        assert login(c, pin="0000").status_code == 401
    r = login(c, pin="0000")
    assert r.status_code == 429 and int(r.headers["Retry-After"]) > 0
    assert "Try again in" in r.json()["detail"]
    assert login(c).status_code == 429                      # the correct PIN is refused while locked
    clock.advance(299)
    assert login(c).status_code == 429                      # still inside the window
    clock.advance(2)
    assert login(c).status_code == 200                      # window passed: signing in works again


def test_lockout_is_per_user_so_other_accounts_still_work(env):
    c, _ = env
    for _ in range(3):
        login(c, user="S-1", pin="0000")
    assert login(c, user="S-1").status_code == 429
    assert login(c, user="S-2").status_code == 200
    assert login(c, user="M-1").status_code == 200


def test_successful_login_clears_the_failure_count(env):
    c, _ = env
    for _ in range(2):
        login(c, pin="0000")
    assert login(c).status_code == 200
    for _ in range(2):
        assert login(c, pin="0000").status_code == 401      # counter restarted, so no lockout yet
    assert login(c).status_code == 200


def test_unknown_users_are_limited_the_same_way(env):
    c, _ = env
    codes = [login(c, user="nobody", pin="0000").status_code for _ in range(4)]
    assert codes == [401, 401, 401, 429]                    # no way to tell a real account from a fake one


def test_guessing_spread_over_many_addresses_hits_the_per_user_ceiling(env, monkeypatch):
    c, _ = env
    monkeypatch.setattr(C, "TRUST_PROXY", True)
    for i in range(6):                                      # each address stays under its own limit of 3
        assert login(c, pin="0000", headers={"X-Forwarded-For": f"10.0.0.{i}"}).status_code == 401
    assert login(c, headers={"X-Forwarded-For": "10.0.0.99"}).status_code == 429


def test_spoofed_forwarded_header_is_ignored_unless_proxy_is_trusted(env):
    c, _ = env
    for i in range(3):
        assert login(c, pin="0000", headers={"X-Forwarded-For": f"10.1.1.{i}"}).status_code == 401
    assert login(c, headers={"X-Forwarded-For": "10.1.1.250"}).status_code == 429   # changing the header did not help


def test_odd_input_is_rejected_cleanly(env):
    c, _ = env
    assert login(c, pin="péé").status_code == 401                          # non-ASCII PIN used to be a server error
    assert login(c, user="x" * 65).status_code == 422
    assert login(c, pin="x" * 129).status_code == 422


# ---------------------------------------------------------------- expiry
def test_token_works_until_the_configured_lifetime_then_stops(env):
    c, clock = env
    r = login(c)
    assert r.json()["expires_in"] == 600
    h = hdr(r)
    clock.advance(599)
    assert c.get("/api/state", headers=h).status_code == 200
    clock.advance(2)
    for path in ("/api/state", "/api/users", "/api/metrics", "/api/rules", "/api/config-log", "/api/feedback", "/api/outbox"):
        assert c.get(path, headers=h).status_code == 401, path
    assert c.post("/api/flags/1/transition", headers=h, json={"to": "IN_REVIEW"}).status_code == 401
    assert login(c).status_code == 200                      # signing in again gives a fresh token


def test_lifetime_is_configurable(env, monkeypatch):
    c, clock = env
    monkeypatch.setattr(C, "SESSION_TTL_SECONDS", 30)
    r = login(c)
    assert r.json()["expires_in"] == 30
    clock.advance(31)
    assert c.get("/api/state", headers=hdr(r)).status_code == 401


def test_expired_manager_token_cannot_edit_rules_or_control_replay(env):
    c, clock = env
    h = hdr(login(c, user="M-1"))
    assert c.get("/api/rules", headers=h).status_code == 200
    clock.advance(601)
    assert c.put("/api/rules/GEOFENCE", headers=h, json={"severity": "LOW"}).status_code == 401
    assert c.post("/api/replay", headers=h, json={"action": "reset"}).status_code == 401


# ---------------------------------------------------------------- logout and switching users
def test_logout_invalidates_the_token_everywhere(env):
    c, _ = env
    h = hdr(login(c))
    assert c.get("/api/state", headers=h).status_code == 200
    assert c.post("/api/logout", headers=h).json() == {"ok": True}
    for path in ("/api/state", "/api/users", "/api/metrics", "/api/rules", "/api/config-log"):
        assert c.get(path, headers=h).status_code == 401, path
    assert c.post("/api/flags/1/comment", headers=h, json={"note": "x"}).status_code == 401


def test_logout_is_idempotent_and_leaves_other_sessions_alone(env):
    c, _ = env
    a, b = hdr(login(c, user="S-1")), hdr(login(c, user="S-2"))
    assert c.post("/api/logout", headers=a).status_code == 200
    assert c.post("/api/logout", headers=a).status_code == 200                  # already gone
    assert c.post("/api/logout").status_code == 200                              # no token at all
    assert c.post("/api/logout", headers={"X-Token": "garbage"}).status_code == 200
    assert c.get("/api/state", headers=b).status_code == 200                     # S-2 unaffected


def test_signing_in_as_another_user_ends_the_previous_session(env):
    c, _ = env
    a = hdr(login(c, user="S-1"))
    b = hdr(login(c, user="S-2", headers=a))                # same browser sends its current token
    assert c.get("/api/state", headers=a).status_code == 401
    me = c.get("/api/state", headers=b).json()["user"]["id"]
    assert me == "S-2"


def test_a_second_device_signing_in_does_not_kick_out_the_first(env):
    c, _ = env
    a = hdr(login(c, user="S-1"))
    login(c, user="S-1")                                    # no token sent: a different device
    assert c.get("/api/state", headers=a).status_code == 200


def test_permissions_are_unchanged_after_a_fresh_login(env):
    c, _ = env
    s1, mgr = hdr(login(c, user="S-1")), hdr(login(c, user="M-1"))
    assert c.put("/api/rules/GEOFENCE", headers=s1, json={"severity": "LOW"}).status_code == 403
    assert c.post("/api/replay", headers=s1, json={"action": "reset"}).status_code == 403
    assert [u["id"] for u in c.get("/api/users", headers=s1).json()] == ["S-1"]
    assert len(c.get("/api/users", headers=mgr).json()) == 3
