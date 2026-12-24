"""E1: alert delivery runs in its own background worker. Detection only queues (and wakes the worker); it never talks to a gateway,
and nothing talks to a gateway while the database lock is held, so a slow or dead gateway cannot stall detection or the API.

The gateways are fakes that block on an Event: no network is used and nothing is sent. Every database is in memory or a temporary
file. Blocking fakes are always released in the fixture's teardown, so a failing test cannot leave a thread hanging."""
import io
import json
import smtplib
import threading
import time

import pytest
from fastapi.testclient import TestClient

from app import alerts
from app import config as C
from app.db import Db
from app.replay import Replay
from db_support import advance_day, login, make

WAIT = 15            # seconds a test waits for the worker before it calls the test failed


def wait_until(pred, timeout=WAIT):
    end = time.time() + timeout
    while time.time() < end:
        if pred():
            return True
        time.sleep(0.02)
    return False


def in_thread(fn, timeout=WAIT):
    """Run fn on another thread and fail if it does not finish: a blocked database lock shows up as a hang here, not in pytest."""
    box = {}

    def run():
        try:
            box["result"] = fn()
        except BaseException as e:           # reported to the test, never swallowed
            box["error"] = e
    t = threading.Thread(target=run, daemon=True)
    t.start()
    t.join(timeout)
    assert not t.is_alive(), "blocked: the call did not finish while the gateway was blocked"
    if "error" in box:
        raise box["error"]
    return box.get("result")


class Gateway:
    """The webhook. `block` makes every call wait on `release`; `fail_channels` makes calls for those channels time out."""

    def __init__(self):
        self.block, self.fail_channels, self.up = False, set(), True
        self.entered, self.release = threading.Event(), threading.Event()
        self.calls, self._lock = [], threading.Lock()

    def urlopen(self, req, timeout=0):
        body = json.loads(req.data)
        if self.block:
            self.entered.set()
            self.release.wait(60)
        if not self.up or body["channel"] in self.fail_channels:
            raise TimeoutError("gateway down")
        with self._lock:
            self.calls.append(body)
        return io.BytesIO(b"ok")


@pytest.fixture()
def gw(monkeypatch):
    g = Gateway()
    monkeypatch.setattr(C, "ALERT_WEBHOOK_URL", "https://hooks.example.test/x")
    monkeypatch.setattr(C, "SMTP_HOST", "")
    monkeypatch.setattr(C, "NOTIFY_POLL_SECONDS", 0.05)
    monkeypatch.setattr(alerts.urllib.request, "urlopen", g.urlopen)
    yield g
    g.release.set()


@pytest.fixture()
def world(gw):
    """A synthetic engine with a real delivery worker thread. Nothing is detected yet."""
    db, inv, rp = make(":memory:")
    assert rp.prepare() == "seeded"
    n = rp.engine.notifier
    yield db, rp, n
    gw.release.set()
    n.stop()


def sent_rows(db, status="sent"):
    return db.all("SELECT * FROM outbox WHERE channel!='in_app' AND status=?", (status,))


def unsent(db):
    return db.all("SELECT * FROM outbox WHERE status IN ('pending','failed')")


# ===================================================================== detection never sends
def test_detection_makes_no_network_call_and_leaves_every_alert_pending(world, gw, monkeypatch):
    db, rp, n = world                       # the worker is NOT started
    smtp = []
    monkeypatch.setattr(C, "SMTP_HOST", "smtp.example.test")
    monkeypatch.setattr(smtplib, "SMTP", lambda *a, **k: smtp.append(a) or (_ for _ in ()).throw(AssertionError("SMTP in detection")))
    advance_day(rp)
    assert db.one("SELECT COUNT(*) n FROM flags")["n"] == 13
    assert gw.calls == [] and smtp == []
    assert {r["status"] for r in db.all("SELECT status FROM outbox")} == {"pending"}      # queued with the flags, nothing attempted


def test_the_worker_delivers_what_detection_queued(world, gw):
    db, rp, n = world
    advance_day(rp)
    n.start()
    assert wait_until(lambda: not unsent(db))
    assert {r["status"] for r in sent_rows(db)} == {"sent"} and len(gw.calls) == len(sent_rows(db))
    assert {r["status"] for r in db.all("SELECT status FROM outbox WHERE channel='in_app'")} == {"delivered"}


# ===================================================================== a blocked gateway
def block_the_webhook(world, gw):
    db, rp, n = world
    gw.block = True
    n.start()
    advance_day(rp)                         # flags exist, the worker picks the first alerts up and blocks inside the gateway
    assert gw.entered.wait(WAIT), "the worker never reached the gateway"


def test_detection_continues_while_a_webhook_is_blocked(world, gw):
    db, rp, n = world
    gw.block = True
    n.start()
    advance_day(rp)                         # advance_day returned: detection did not wait for the gateway
    assert gw.entered.wait(WAIT) and not gw.release.is_set()
    assert db.one("SELECT COUNT(*) n FROM flags")["n"] == 13
    more = in_thread(lambda: rp.engine.evaluate(C.SIM_END))        # a further detection pass while the gateway is still blocked
    assert more is not None and gw.calls == []


def test_the_database_lock_is_free_during_network_io(world, gw):
    db, rp, n = world
    block_the_webhook(world, gw)
    assert db.lock.acquire(timeout=2), "the database lock was held while the worker waited for the gateway"
    db.lock.release()
    other = {}

    def other_thread():                     # another thread takes the lock and writes
        with db.lock:
            db.run("UPDATE rules SET severity=severity WHERE id='GEOFENCE'")
            other["rows"] = len(db.all("SELECT id FROM flags"))
    in_thread(other_thread)
    assert other["rows"] == 13 and not gw.release.is_set()


def test_api_requests_complete_while_the_gateway_is_blocked(world, gw, monkeypatch):
    from app import main
    db, rp, n = world
    monkeypatch.setattr(main, "db", db)
    monkeypatch.setattr(main, "replay", rp)
    c = TestClient(main.app, raise_server_exceptions=False)
    block_the_webhook(world, gw)
    h = in_thread(lambda: login(c, "M-1"))
    state = in_thread(lambda: c.get("/api/state", headers=h))
    outbox = in_thread(lambda: c.get("/api/outbox", headers=login(c, "S-1")))
    rules = in_thread(lambda: c.put("/api/rules/GEOFENCE", headers=h, json={"severity": "LOW"}))
    assert state.status_code == 200 and outbox.status_code == 200 and rules.status_code == 200
    assert not gw.release.is_set() and gw.calls == []            # all of that happened while the gateway was still blocked


def test_a_blocked_smtp_server_does_not_stall_detection_or_the_database(world, gw, monkeypatch):
    db, rp, n = world
    entered, release = threading.Event(), threading.Event()

    class SlowSmtp:
        def __init__(self, *a, **k):
            entered.set()
            release.wait(60)                # the server accepts the connection and then says nothing

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def starttls(self, **k):
            pass

        def send_message(self, m):
            pass
    monkeypatch.setattr(C, "SMTP_HOST", "smtp.example.test")
    monkeypatch.setattr(C, "SMTP_FROM", "a@example.test")
    monkeypatch.setattr(C, "SMTP_USER", "")
    monkeypatch.setattr(C, "ALERT_WEBHOOK_URL", "")
    monkeypatch.setattr(smtplib, "SMTP", SlowSmtp)
    n.start()
    try:
        advance_day(rp)
        assert entered.wait(WAIT)
        assert db.lock.acquire(timeout=2)
        db.lock.release()
        assert in_thread(lambda: rp.engine.evaluate(C.SIM_END)) is not None
        assert db.one("SELECT COUNT(*) n FROM flags")["n"] == 13 and not release.is_set()
    finally:
        release.set()


def test_a_gateway_timeout_is_recorded_as_failed_and_the_other_channels_still_go_out(world, gw):
    db, rp, n = world
    gw.fail_channels = {"sms"}              # the SMS bridge times out; whatsapp and email are fine
    advance_day(rp)
    n.start()
    assert wait_until(lambda: not db.all("SELECT id FROM outbox WHERE status='pending'"))
    by = {}
    for r in db.all("SELECT channel, status, detail FROM outbox WHERE channel!='in_app'"):
        by.setdefault(r["channel"], set()).add((r["status"], r["detail"]))
    assert by["sms"] == {("failed", "webhook: TimeoutError")}
    assert all(st == "sent" for ch, v in by.items() if ch != "sms" for st, _ in v)
    assert any(ch != "sms" for ch in by), "the test needs another channel to compare with"


def test_failed_alerts_are_retried_by_the_worker_and_then_sent_once(world, gw, monkeypatch):
    db, rp, n = world
    monkeypatch.setattr(C, "NOTIFY_RETRY_SECONDS", 0)
    gw.up = False
    advance_day(rp)
    n.start()
    assert wait_until(lambda: sent_rows(db, "failed"))
    assert gw.calls == []
    gw.up = True
    assert wait_until(lambda: not unsent(db))
    total = len(sent_rows(db))
    time.sleep(0.4)                                                  # more passes: nothing is sent twice
    assert len(gw.calls) == total and {r["status"] for r in sent_rows(db)} == {"sent"}


# ===================================================================== restart and concurrency
def test_pending_alerts_survive_a_process_restart_and_are_delivered(tmp_path, gw):
    path = tmp_path / "e1.db"
    db1, _, rp1 = make(path)
    rp1.prepare()
    advance_day(rp1)                                                 # first process: detects, queues, then "dies" before sending
    pending = db1.all("SELECT id FROM outbox WHERE channel!='in_app' AND status='pending'")
    assert pending and gw.calls == []
    db1.conn.close()
    db2 = Db(str(path))                                              # second process, same file
    rp2 = Replay(db2, speed=0)
    assert rp2.prepare() == "resumed"
    n2 = rp2.engine.notifier
    n2.start()
    try:
        assert wait_until(lambda: not unsent(db2))
        assert len(sent_rows(db2)) == len(pending) and len(gw.calls) == len(pending)
    finally:
        n2.stop()


def test_two_attempts_on_the_same_alert_send_it_once_even_while_the_gateway_is_slow(world, gw):
    db, rp, n = world
    advance_day(rp)
    row = db.one("SELECT id FROM outbox WHERE channel='sms' ORDER BY id LIMIT 1")
    gw.block = True
    first = threading.Thread(target=n._attempt, args=(row["id"],), daemon=True)
    first.start()
    assert gw.entered.wait(WAIT)
    n._attempt(row["id"])                                            # a second worker meets the claim and does nothing
    assert gw.calls == []
    gw.release.set()
    first.join(WAIT)
    assert len(gw.calls) == 1 and db.one("SELECT status FROM outbox WHERE id=?", (row["id"],))["status"] == "sent"


def test_several_workers_running_at_once_send_each_alert_once(world, gw):
    db, rp, n = world
    advance_day(rp)
    total = len(db.all("SELECT id FROM outbox WHERE channel!='in_app'"))
    threads = [threading.Thread(target=n.deliver_due, kwargs={"parallel": False, "limit": 10_000}, daemon=True) for _ in range(6)]
    [t.start() for t in threads]
    [t.join(WAIT) for t in threads]
    assert len(gw.calls) == total == len(sent_rows(db))


def test_stopping_the_worker_does_not_wait_for_a_blocked_gateway_and_the_alert_is_not_lost(world, gw):
    db, rp, n = world
    block_the_webhook(world, gw)
    t0 = time.time()
    n.stop(timeout=1.0)
    assert time.time() - t0 < 5
    stuck = db.all("SELECT id FROM outbox WHERE channel!='in_app' AND status='pending'")
    assert stuck                                                     # still queued: it will be sent after the next start
    gw.block = False
    gw.release.set()
    n.start()
    assert wait_until(lambda: not unsent(db))


def test_alert_recipients_stay_isolated_by_team(world, gw):
    db, rp, n = world
    advance_day(rp)
    n.start()
    assert wait_until(lambda: not unsent(db))
    by_flag = {f["id"]: f["supervisor_id"] for f in db.all("SELECT id, supervisor_id FROM flags")}
    contact = {u["id"]: {u["phone"], u["email"]} for u in db.all("SELECT * FROM users")}
    assert all(r["recipient_id"] == by_flag[r["flag_id"]] for r in db.all("SELECT * FROM outbox"))
    for call in gw.calls:
        assert call["to"] in contact[by_flag[int(call["text"].split("#/flags/")[1])]]
