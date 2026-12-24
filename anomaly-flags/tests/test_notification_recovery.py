"""A failed or interrupted alert stays visible and is retried; a delivered one is never sent again. The gateway is a fake:
no network is used and nothing is sent."""
import smtplib

import pytest

from app import alerts
from app import config as C
from app import workflow
from app.db import Db
from app.replay import Replay
from db_support import advance_day


class Gateway:
    def __init__(self):
        self.up, self.calls, self.crash = True, [], None

    def urlopen(self, req, timeout=0):
        if self.crash:
            raise self.crash
        if not self.up:
            raise TimeoutError("gateway down")
        import io
        import json
        self.calls.append(json.loads(req.data))
        return io.BytesIO(b"ok")


@pytest.fixture()
def gw(monkeypatch):
    g = Gateway()
    monkeypatch.setattr(C, "ALERT_WEBHOOK_URL", "https://hooks.example.test/x")
    monkeypatch.setattr(C, "SMTP_HOST", "")
    monkeypatch.setattr(alerts.urllib.request, "urlopen", g.urlopen)
    return g


@pytest.fixture()
def world():
    db = Db(":memory:")
    r = Replay(db)
    r.reset()
    clock = [1_000_000.0]
    r.engine.notifier.clock = lambda: clock[0]
    return db, r, clock


def deliver(world):
    """One pass of the delivery worker, run by hand (detection never sends)."""
    world[1].engine.notifier.deliver_due(limit=100_000)


def run_day(world):
    """Detect the whole day, then let the delivery worker take one pass over what was queued."""
    advance_day(world[1])
    deliver(world)


def again(world, times=1):
    """Later detection runs and delivery passes, each past the retry interval."""
    db, r, clock = world
    for _ in range(times):
        clock[0] += C.NOTIFY_RETRY_SECONDS + 1
        r.engine.evaluate(C.ist(21))
        deliver(world)


def drain(world):
    for _ in range(15):
        again(world)


def rows(db, where="channel!='in_app'"):
    return db.all(f"SELECT * FROM outbox WHERE {where} ORDER BY id")


def test_a_successful_alert_is_recorded_once_and_never_repeated(world, gw):
    db, r, _ = world
    run_day(world)
    assert rows(db) and {x["status"] for x in rows(db)} == {"sent"}
    sent = len(gw.calls)
    again(world, 3)
    assert len(gw.calls) == sent == len(rows(db))


def test_a_failed_alert_keeps_the_flag_and_is_visible(world, gw):
    db, r, _ = world
    gw.up = False
    run_day(world)
    assert db.one("SELECT COUNT(*) n FROM flags")["n"] == 13
    assert {x["status"] for x in rows(db)} == {"failed"}
    assert {x["status"] for x in rows(db, "channel='in_app'")} == {"delivered"}
    assert {f["status"] for f in db.all("SELECT status FROM flags")} == {"OPEN"}
    assert db.one("SELECT COUNT(*) n FROM audit")["n"] == 13                      # alerting never writes workflow history


def test_retry_delivers_after_recovery_and_only_once(world, gw):
    db, r, _ = world
    gw.up = False
    run_day(world)
    total = len(rows(db))
    gw.up = True
    drain(world)
    assert {x["status"] for x in rows(db)} == {"sent"} and len(rows(db)) == total
    assert len(gw.calls) == total
    again(world, 3)
    assert len(gw.calls) == total


def test_retries_wait_for_the_interval(world, gw):
    db, r, clock = world
    gw.up = False
    run_day(world)
    gw.up = True
    r.engine.evaluate(C.ist(21))                                                   # same moment: too soon
    deliver(world)
    assert gw.calls == []


def test_alerts_go_only_to_the_responsible_supervisor_also_on_retry(world, gw):
    db, r, _ = world
    gw.up = False
    run_day(world)
    gw.up = True
    drain(world)
    contact = {u["id"]: {u["phone"], u["email"]} for u in db.all("SELECT * FROM users")}
    by_flag = {f["id"]: f["supervisor_id"] for f in db.all("SELECT * FROM flags")}
    assert all(x["recipient_id"] == by_flag[x["flag_id"]] for x in rows(db, "1=1"))
    for call in gw.calls:
        fid = int(call["text"].split("#/flags/")[1])
        assert call["to"] in contact[by_flag[fid]]


def test_an_interrupted_delivery_stays_pending_and_is_recovered(world, gw):
    db, r, _ = world
    gw.crash = KeyboardInterrupt()                                                 # the process dies mid-send
    advance_day(r)
    with pytest.raises(KeyboardInterrupt):
        deliver(world)
    f = db.one("SELECT * FROM flags ORDER BY id LIMIT 1")
    assert f and "pending" in {x["status"] for x in rows(db)}
    gw.crash = None
    drain(world)
    assert {x["status"] for x in rows(db, f"channel!='in_app' AND flag_id={f['id']}")} == {"sent"}


def test_an_unexpected_notifier_error_is_logged_and_does_not_stop_detection(world, gw, monkeypatch, caplog):
    db, r, _ = world
    real = r.engine.notifier._deliver
    monkeypatch.setattr(r.engine.notifier, "_deliver", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("bug")))
    run_day(world)
    assert db.one("SELECT COUNT(*) n FROM flags")["n"] == 13 and "bug" in caplog.text
    assert {x["status"] for x in rows(db)} <= {"pending", "failed"}
    monkeypatch.setattr(r.engine.notifier, "_deliver", real)
    drain(world)
    assert {x["status"] for x in rows(db)} == {"sent"}


def test_a_flag_that_is_already_handled_is_not_alerted_late(world, gw):
    db, r, _ = world
    gw.up = False
    run_day(world)
    f = db.one("SELECT * FROM flags WHERE supervisor_id='S-1' ORDER BY id LIMIT 1")
    workflow.transition(db, f["id"], db.one("SELECT * FROM users WHERE id='S-1'"), "DISMISSED", C.ist(21), "seen", "DUPLICATE_FLAG")
    gw.up = True
    drain(world)
    assert {x["status"] for x in rows(db, f"channel!='in_app' AND flag_id={f['id']}")} == {"failed"}
    assert not any(c["text"].endswith(f"#/flags/{f['id']}") for c in gw.calls)


def test_when_email_went_out_but_the_bridge_failed_only_the_bridge_is_retried(world, gw, monkeypatch):
    db, r, _ = world
    mails = []

    class Smtp:
        def __init__(self, *a, **k):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def starttls(self, **k):
            pass

        def send_message(self, m):
            mails.append(m["To"])

    monkeypatch.setattr(C, "SMTP_HOST", "smtp.example.test")
    monkeypatch.setattr(C, "SMTP_USER", "")
    monkeypatch.setattr(C, "SMTP_FROM", "a@example.test")
    monkeypatch.setattr(smtplib, "SMTP", Smtp)
    gw.up = False
    run_day(world)
    email = rows(db, "channel='email'")
    assert email and {(x["status"], x["detail"]) for x in email} == {("failed", "smtp sent; webhook: TimeoutError")}
    assert len(mails) == len(email)
    gw.up = True
    drain(world)
    assert {x["status"] for x in rows(db, "channel='email'")} == {"sent"} and len(mails) == len(email)


def test_a_second_attempt_on_a_delivered_alert_sends_nothing(world, gw):
    """What a second thread holding a stale list of unsent alerts would do."""
    db, r, _ = world
    run_day(world)
    sent = len(gw.calls)
    for x in rows(db, "1=1"):
        r.engine.notifier._attempt(x["id"])
    assert len(gw.calls) == sent
