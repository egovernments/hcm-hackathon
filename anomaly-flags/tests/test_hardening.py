"""Regression tests for the review-and-hardening pass: sign-in limiter eviction, atomic workflow transitions, request bounds,
rule-parameter validation, alert-channel safety, response headers, and the page's third-party resources."""
import math
import re
import sqlite3
import subprocess
import sys
import time
from pathlib import Path

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app import auth
from app import config as C
from app import workflow
from app.alerts import Notifier
from app.db import Db

ROOT = Path(__file__).resolve().parent.parent


class Clock:
    def __init__(self):
        self.t = 1_000_000.0

    def __call__(self):
        return self.t


# ---------------------------------------------------------------------------------------------- sign-in limiter eviction
@pytest.fixture()
def limiter(monkeypatch):
    clock = Clock()
    monkeypatch.setattr(auth, "clock", clock)
    monkeypatch.setattr(C, "LOGIN_MAX_FAILURES", 3)
    monkeypatch.setattr(C, "LOGIN_USER_MAX_FAILURES", 6)
    monkeypatch.setattr(C, "LOGIN_WINDOW_SECONDS", 300)
    monkeypatch.setattr(auth, "_MAX_KEYS", 40)
    return auth.LoginLimiter(), clock


def test_spraying_random_user_ids_cannot_reset_an_existing_lockout(limiter):
    lim, clock = limiter
    for _ in range(3):
        lim.fail("10.0.0.1", "victim")
    assert lim.retry_after("10.0.0.1", "victim") > 0
    for i in range(500):                                   # far more distinct keys than the table holds
        lim.fail(f"10.1.{i // 250}.{i % 250}", f"random-{i}")
    assert lim.retry_after("10.0.0.1", "victim") > 0, "the lockout was forgotten when the table filled up"
    assert len(lim._f) <= auth._MAX_KEYS


def test_a_per_user_lockout_spread_over_many_addresses_also_survives_spraying(limiter):
    lim, clock = limiter
    for i in range(6):
        lim.fail(f"10.2.0.{i}", "victim2")
    assert lim.retry_after("10.9.9.9", "victim2") > 0       # the user-wide ceiling applies to a brand-new address
    for i in range(500):
        lim.fail(f"10.3.{i // 250}.{i % 250}", f"noise-{i}")
    assert lim.retry_after("10.9.9.9", "victim2") > 0


def test_memory_stays_bounded_even_if_everything_is_locked_out_and_lockouts_still_expire(limiter):
    lim, clock = limiter
    for i in range(120):
        for _ in range(3):
            lim.fail(f"10.4.0.{i}", f"locked-{i}")
    assert len(lim._f) <= auth._MAX_KEYS
    clock.t += 301                                          # window passes
    assert lim.retry_after("10.4.0.119", "locked-119") == 0
    lim.fail("1.1.1.1", "later")
    assert len(lim._f) < auth._MAX_KEYS


def test_memory_stays_bounded_when_every_single_entry_is_a_lockout(limiter, monkeypatch):
    lim, clock = limiter
    monkeypatch.setattr(C, "LOGIN_USER_MAX_FAILURES", 3)                # both kinds of key lock after 3 failures: nothing is "unlocked"
    for i in range(200):
        for _ in range(3):
            lim.fail(f"10.5.0.{i % 250}", f"all-locked-{i}")
    assert len(lim._f) <= auth._MAX_KEYS
    assert lim.retry_after("10.5.0.199", "all-locked-199") > 0          # the most recent lockouts are the ones kept


def test_making_room_never_evicts_the_entries_that_are_being_updated(limiter, monkeypatch):
    lim, clock = limiter
    monkeypatch.setattr(auth, "_MAX_KEYS", 6)
    for i in range(6):                                                  # a full table in which every entry is a lockout
        lim._f[(f"ip{i}", f"u{i}")] = [clock.t + i] * 3
    victim = ("ip0", "u0")                                              # ... and the one being updated is the OLDEST
    lim._make_room(clock.t + 10, {victim})
    assert victim in lim._f and len(lim._f) < 6                         # room was made, but not at the victim's expense
    assert ("ip1", "u1") not in lim._f                                  # the oldest unprotected lockout went instead


# ---------------------------------------------------------------------------------------------- atomic transitions
def _db_with_flag(status="OPEN", path=":memory:"):
    db = Db(str(path))
    db.run("INSERT INTO flags(id,rule_id,worker_id,team_id,supervisor_id,severity,status,title,evidence,dedupe_key) "
           "VALUES(1,'RATE','W-01','T-N','S-1','HIGH',?,'t','{}','k1')", (status,))
    return db


SUP = {"id": "S-1", "role": "supervisor"}


def _commit_elsewhere(path, sql):
    """A competing writer: its own connection and its own committed transaction, so our rollback cannot undo it."""
    other = sqlite3.connect(str(path))
    with other:
        other.execute(sql)
    other.close()


def test_a_transition_that_loses_a_race_is_refused_and_leaves_no_audit_row(tmp_path):
    db = _db_with_flag("OPEN", tmp_path / "race.db")
    orig, state = db.run, {"raced": False}

    def run(sql, args=()):
        if not state["raced"] and sql.startswith("UPDATE flags SET status"):
            state["raced"] = True                           # another request wins between our read and our write
            _commit_elsewhere(tmp_path / "race.db", "UPDATE flags SET status='DISMISSED' WHERE id=1")
        return orig(sql, args)
    db.run = run
    with pytest.raises(workflow.WorkflowError) as e:
        workflow.transition(db, 1, SUP, "IN_REVIEW", 100.0)
    assert e.value.status == 409
    assert db.one("SELECT status FROM flags WHERE id=1")["status"] == "DISMISSED"          # the winner's state is untouched
    assert db.one("SELECT COUNT(*) n FROM audit")["n"] == 0


def test_a_dismissal_that_loses_a_race_writes_no_dismissal_and_no_audit_row(tmp_path):
    db = _db_with_flag("OPEN", tmp_path / "race.db")
    orig, state = db.run, {"raced": False}

    def run(sql, args=()):
        if not state["raced"] and sql.startswith("UPDATE flags SET status"):
            state["raced"] = True
            _commit_elsewhere(tmp_path / "race.db", "UPDATE flags SET status='IN_REVIEW' WHERE id=1")     # someone moved it first
        return orig(sql, args)
    db.run = run
    with pytest.raises(workflow.WorkflowError) as e:
        workflow.transition(db, 1, SUP, "DISMISSED", 100.0, "not a problem", "DATA_ENTRY_ERROR")      # a TERMINAL move
    assert e.value.status == 409
    f = db.one("SELECT status, closed_sim FROM flags WHERE id=1")
    assert f["status"] == "IN_REVIEW" and f["closed_sim"] is None
    assert db.one("SELECT COUNT(*) n FROM audit")["n"] == 0 and db.one("SELECT COUNT(*) n FROM dismissals")["n"] == 0


def test_normal_transitions_still_work_write_one_audit_row_each_and_reject_stale_moves():
    db = _db_with_flag("OPEN")
    workflow.transition(db, 1, SUP, "IN_REVIEW", 100.0)
    workflow.transition(db, 1, SUP, "VALIDATED", 101.0, "checked the data")
    assert db.one("SELECT status FROM flags WHERE id=1")["status"] == "VALIDATED"
    assert [r["to_status"] for r in db.all("SELECT to_status FROM audit ORDER BY id")] == ["IN_REVIEW", "VALIDATED"]
    with pytest.raises(workflow.WorkflowError) as e:
        workflow.transition(db, 1, SUP, "IN_REVIEW", 102.0)            # not an allowed edge any more
    assert e.value.status == 400
    workflow.transition(db, 1, SUP, "ACTION_TAKEN", 103.0, "called supervisor")
    workflow.transition(db, 1, SUP, "CLOSED", 104.0, "done")
    f = db.one("SELECT status, closed_sim FROM flags WHERE id=1")
    assert f["status"] == "CLOSED" and f["closed_sim"] == 104.0


# ---------------------------------------------------------------------------------------------- rule parameter validation
@pytest.mark.parametrize("bad", [float("nan"), float("inf"), -float("inf"), -1, 100001, True, "8", None])
def test_numeric_rule_parameters_must_be_finite_non_negative_numbers(bad):
    with pytest.raises(workflow.WorkflowError):
        workflow._validate_param("max_per_minute", 8, bad)
    workflow._validate_param("max_per_minute", 8, 8)
    workflow._validate_param("radius_factor", 1.0, 1.5)


DEFAULT_CP = [{"at": "12:00", "min_pct": 25}]


@pytest.mark.parametrize("bad", [
    [1], ["12:00"], [None], [{"at": "12:00"}], [{"at": "12:00", "min_pct": 25, "extra": "x"}], [{"at": "99:00", "min_pct": 25}],
    [{"at": "12:00", "min_pct": float("nan")}], [], "12:00", {"at": "12:00", "min_pct": 25},
    [{"at": "12:00", "min_pct": 25}] * (workflow.MAX_LIST_ITEMS + 1),
])
def test_list_rule_parameters_must_be_exact_well_formed_items(bad):
    with pytest.raises(workflow.WorkflowError):
        workflow._validate_param("checkpoints", DEFAULT_CP, bad)


def test_valid_checkpoint_lists_are_still_accepted():
    workflow._validate_param("checkpoints", DEFAULT_CP, [{"at": "12:00", "min_pct": 25}, {"at": "15:30", "min_pct": 60.5}])


# ---------------------------------------------------------------------------------------------- API: bounds, headers
@pytest.fixture(scope="module")
def env():
    from app import main
    main.replay.reset()
    t = C.SIM_START
    while t < C.SIM_END:
        t += 300
        main.replay.advance_to(t)
    main.replay.sim_anchor, main.replay.wall_anchor = t, time.time()
    c = TestClient(main.app)
    heads = {u: {"X-Token": c.post("/api/login", json={"user_id": u, "pin": C.DEMO_PIN}).json()["token"]} for u in ("S-1", "S-2", "M-1")}
    return main, c, heads


def open_flag(main, supervisor):
    return main.db.one("SELECT id FROM flags WHERE supervisor_id=? AND status='OPEN' ORDER BY id DESC LIMIT 1", (supervisor,))["id"]


def test_notes_comments_and_fields_are_length_limited(env):
    main, c, h = env
    fid = open_flag(main, "S-1")
    r = c.post(f"/api/flags/{fid}/comment", json={"note": "x" * (main.MAX_NOTE + 1)}, headers=h["S-1"])
    assert r.status_code == 422
    r = c.post(f"/api/flags/{fid}/transition", json={"to": "IN_REVIEW", "note": "y" * (main.MAX_NOTE + 1)}, headers=h["S-1"])
    assert r.status_code == 422
    assert c.post(f"/api/flags/{fid}/transition", json={"to": "I" * 33}, headers=h["S-1"]).status_code == 422
    assert c.post(f"/api/flags/{fid}/transition", json={"to": "DISMISSED", "reason_code": "R" * 65}, headers=h["S-1"]).status_code == 422
    assert main.db.one("SELECT status FROM flags WHERE id=?", (fid,))["status"] == "OPEN"          # nothing was changed or stored
    assert c.post(f"/api/flags/{fid}/comment", json={"note": "z" * main.MAX_NOTE}, headers=h["S-1"]).status_code == 200   # the limit itself is fine


@pytest.mark.parametrize("body", [
    {"action": "jump", "speed": 24}, {"action": "jump", "speed": -1}, {"action": "jump", "speed": 1e9}, {"action": "jump"},
    {"action": "speed", "speed": 3001}, {"action": "speed", "speed": -5}, {"action": "speed"},
    {"action": "reset", "speed": -5}, {"action": "reset", "speed": 5000}, {"action": "explode"}, {"action": "x" * 17},
])
def test_replay_controls_reject_out_of_range_values_instead_of_failing_with_a_500(env, body):
    main, c, h = env
    sim_before = main.db.one("SELECT COUNT(*) n FROM events")["n"]
    r = c.post("/api/replay", json=body, headers=h["M-1"])
    assert r.status_code in (400, 422), (body, r.status_code)
    assert main.db.one("SELECT COUNT(*) n FROM events")["n"] == sim_before                 # a rejected reset did not wipe anything


def test_replay_controls_with_non_finite_values_are_rejected_directly(env):
    main, _, _ = env
    mgr = {"id": "M-1", "role": "manager"}
    for action in ("jump", "speed", "reset"):
        for bad in (float("nan"), float("inf")):
            with pytest.raises(HTTPException) as e:
                main.replay_ctl(main.Ctl(action=action, speed=bad), mgr)
            assert e.value.status_code == 400


def test_only_the_manager_can_use_replay_controls_still(env):
    _, c, h = env
    assert c.post("/api/replay", json={"action": "speed", "speed": 10}, headers=h["S-1"]).status_code == 403


def test_security_headers_are_on_pages_static_files_and_api_responses(env):
    _, c, h = env
    for path, headers in (("/", {}), ("/static/app.js", {}), ("/api/health", {}), ("/api/state", h["S-1"]), ("/api/state", {})):
        r = c.get(path, headers=headers)
        assert r.headers["x-content-type-options"] == "nosniff", path
        assert r.headers["x-frame-options"] == "DENY" and r.headers["referrer-policy"] == "no-referrer", path
        csp = r.headers["content-security-policy"]
        assert "frame-ancestors 'none'" in csp and "object-src 'none'" in csp and "default-src 'self'" in csp
        script_src = re.search(r"script-src ([^;]*)", csp).group(1)
        assert "'unsafe-inline'" not in script_src and "'unsafe-eval'" not in csp
    assert c.get("/api/state", headers=h["S-1"]).headers["cache-control"] == "no-store"      # locations and notes are never cached
    assert c.get("/api/state").headers["cache-control"] == "no-store"                         # including error responses
    assert "no-store" not in c.get("/").headers.get("cache-control", "")


def test_page_loads_only_pinned_leaflet_files_with_subresource_integrity():
    html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
    tags = re.findall(r"<(?:script|link)[^>]*(?:src|href)=\"(https?://[^\"]+)\"[^>]*>", html)
    assert sorted(tags) == ["https://unpkg.com/leaflet@1.9.4/dist/leaflet.css", "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"]
    for tag in re.findall(r"<(?:script|link)[^>]*https?://[^>]*>", html):
        assert re.search(r'integrity="sha(256|384|512)-[A-Za-z0-9+/=]{40,}"', tag) and "crossorigin" in tag, tag
    csp_hosts = set(re.findall(r"https://[a-z*.]+", __import__("app.main", fromlist=["CSP"]).CSP))
    assert csp_hosts == {"https://unpkg.com", "https://*.tile.openstreetmap.org"}


def test_map_tooltips_escape_worker_ids():
    js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
    assert "bindTooltip(`${w.id}" not in js and js.count("bindTooltip(`${esc(w.id)}") == 2


# ---------------------------------------------------------------------------------------------- default PIN visibility
def test_a_default_pin_is_reported_and_an_explicit_one_is_not(monkeypatch, caplog):
    from app import main
    monkeypatch.setattr(C, "DEMO_PIN_IS_DEFAULT", True)
    monkeypatch.setattr(C, "DEMO_PIN", "zz-distinct-pin-9137")           # distinctive, so the check cannot match the logger name
    with caplog.at_level("WARNING", logger="niramaya.app"):
        main.warn_insecure_defaults()
    assert "DEMO_PIN is not set" in caplog.text and "zz-distinct-pin-9137" not in caplog.text      # says so, never prints the PIN
    caplog.clear()
    monkeypatch.setattr(C, "DEMO_PIN_IS_DEFAULT", False)
    with caplog.at_level("WARNING", logger="niramaya.app"):
        main.warn_insecure_defaults()
    assert caplog.text == ""


@pytest.mark.parametrize("env_value,expected", [(None, "True"), ("a-real-secret", "False")])
def test_config_detects_whether_a_pin_was_configured(env_value, expected):
    import os
    e = {k: v for k, v in os.environ.items() if k != "DEMO_PIN"}
    if env_value:
        e["DEMO_PIN"] = env_value
    out = subprocess.run([sys.executable, "-c", "from app import config as C; print(C.DEMO_PIN_IS_DEFAULT)"], cwd=ROOT, env=e,
                         capture_output=True, text=True)
    assert out.stdout.strip() == expected, out.stderr


# ---------------------------------------------------------------------------------------------- alert channels
class FakeSMTP:
    instances = []

    def __init__(self, host, port, timeout=None):
        self.calls = []
        FakeSMTP.instances.append(self)

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def starttls(self, **kw):
        self.calls.append(("starttls", kw))

    def login(self, *a):
        self.calls.append(("login",))

    def send_message(self, m):
        self.calls.append(("send",))


def test_email_uses_a_verifying_tls_context(monkeypatch):
    import ssl
    import smtplib
    FakeSMTP.instances = []
    monkeypatch.setattr(smtplib, "SMTP", FakeSMTP)
    monkeypatch.setattr(C, "SMTP_HOST", "smtp.example.test")
    monkeypatch.setattr(C, "ALERT_WEBHOOK_URL", "")
    status, detail = Notifier(None)._deliver("email", "sup@example.test", "body", 1)
    assert (status, detail) == ("sent", "smtp")
    call = FakeSMTP.instances[0].calls[0]
    ctx = call[1]["context"]
    assert call[0] == "starttls" and ctx.verify_mode == ssl.CERT_REQUIRED and ctx.check_hostname is True


def test_failure_details_name_only_the_error_class_not_its_message(monkeypatch):
    import smtplib
    import urllib.request

    class Boom(FakeSMTP):
        def __init__(self, *a, **k):
            raise ConnectionError("could not reach internal-mail-host-7.corp.example:587")
    monkeypatch.setattr(smtplib, "SMTP", Boom)
    monkeypatch.setattr(C, "SMTP_HOST", "smtp.example.test")
    monkeypatch.setattr(C, "ALERT_WEBHOOK_URL", "https://hooks.example.test/x")

    def fail(*a, **k):
        raise OSError("connect to 10.1.2.3:8443 refused")
    monkeypatch.setattr(urllib.request, "urlopen", fail)
    status, detail = Notifier(None)._deliver("email", "a@b.test", "body", 1)
    assert status == "failed" and detail == "webhook: OSError"
    monkeypatch.setattr(C, "ALERT_WEBHOOK_URL", "")
    assert Notifier(None)._deliver("email", "a@b.test", "body", 1) == ("failed", "smtp: ConnectionError")


@pytest.mark.parametrize("url", ["file:///etc/passwd", "ftp://host/x", "gopher://h", "javascript:alert(1)", "//host/x", "hooks.example.test/x"])
def test_webhook_url_must_be_http_or_https(monkeypatch, url):
    import urllib.request
    called = []
    monkeypatch.setattr(urllib.request, "urlopen", lambda *a, **k: called.append(1))
    monkeypatch.setattr(C, "SMTP_HOST", "")
    monkeypatch.setattr(C, "ALERT_WEBHOOK_URL", url)
    assert Notifier(None)._deliver("sms", "123", "body", 1) == ("failed", "webhook: ValueError")
    assert called == []


def test_https_webhook_is_still_called(monkeypatch):
    import urllib.request

    class R:
        def read(self):
            return b"ok"
    seen = []
    monkeypatch.setattr(urllib.request, "urlopen", lambda req, timeout=None: (seen.append(req.full_url), R())[1])
    monkeypatch.setattr(C, "SMTP_HOST", "")
    monkeypatch.setattr(C, "ALERT_WEBHOOK_URL", "https://hooks.example.test/x")
    assert Notifier(None)._deliver("sms", "123", "body", 1) == ("sent", "webhook") and seen == ["https://hooks.example.test/x"]


# ---------------------------------------------------------------------------------------------- guards must survive `python -O`
def test_input_validation_does_not_depend_on_assert_statements():
    """`python -O` removes asserts; a validation that relied on one would silently accept bad input."""
    code = ("from app import workflow as w\n"
            "for bad in ('99:99', '24:00', '12:60', 'ab:cd', '12', '-1:00', '1:2:3'):\n"
            "    try:\n        w._validate_param('day_start', '07:00', bad)\n    except w.WorkflowError:\n        continue\n"
            "    raise SystemExit('accepted ' + bad)\n"
            "w._validate_param('day_start', '07:00', '19:05')\nw._validate_param('day_start', '07:00', '7:00')\nprint('ok')")
    out = subprocess.run([sys.executable, "-O", "-c", code], cwd=ROOT, capture_output=True, text=True)
    assert out.stdout.strip() == "ok", (out.stdout, out.stderr)


def test_production_code_uses_no_assert_as_a_runtime_guard():
    for f in list((ROOT / "app").glob("*.py")) + list((ROOT / "data-platform" / "extract").glob("*.py")) + \
            list((ROOT / "data-platform" / "backup").glob("*.py")):
        for n, line in enumerate(f.read_text(encoding="utf-8").splitlines(), 1):
            assert not re.match(r"\s*assert\b", line), f"{f.name}:{n} uses assert as a runtime guard"
