"""Alert routing. Every alert goes only to the responsible supervisor of the worker's team.
Channels: in_app (always), sms / whatsapp / email. Delivery adapters:
  - always writes the message to the outbox (visible in the 'Phone' view for demos),
  - email is really sent if SMTP_* env vars are set,
  - any channel is also POSTed to ALERT_WEBHOOK_URL if set (bridge to Slack/Telegram/WhatsApp gateway/n8n).
With neither configured, sms/whatsapp/email are SIMULATED and marked as such.

The outbox row is written as `pending` together with its flag. DETECTION NEVER SENDS: delivery runs in a separate background
thread (start()/stop()), which takes the database lock only for its short reads and writes and never while it talks to a
gateway. A row left `pending` (interrupted, or the process stopped) or `failed` is retried while the flag still awaits review;
any other status is final and never sent again. Delivery is at-least-once: a gateway that accepts a message but times out, or a
crash between sending and recording, can lead to one repeat. One process only: an in-process claim keeps two threads from
sending the same row; nothing coordinates several processes."""
import json
import logging
import smtplib
import ssl
import threading
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from email.message import EmailMessage

from . import config as C
from .db import Db

log = logging.getLogger("anomaly.alerts")
UNSENT = ("pending", "failed")


class Notifier:
    def __init__(self, db: Db, clock=time.time):
        self.db = db
        self.clock = clock
        self._inflight = set()                 # outbox ids being sent right now: the claim that prevents a double send
        self._claim_lock = threading.Lock()
        self._wake_event = threading.Event()
        self._stop_event = threading.Event()
        self._thread = None
        self._pool = None

    def queue(self, flag_id, rule, supervisor_id, now):
        """Record what has to be sent. Sends nothing; the engine calls it inside the transaction that stores the flag."""
        sup = self.db.one("SELECT * FROM users WHERE id=?", (supervisor_id,))
        flag = self.db.one("SELECT * FROM flags WHERE id=?", (flag_id,))
        link = f"{C.PUBLIC_BASE_URL}/#/flags/{flag_id}"
        body = (f"[Niramaya] {flag['severity']} signal #{flag_id}: {flag['title']}. "
                f"Worker {flag['worker_id']}. Please review - this is a signal to check, not a finding. {link}")
        for ch in ["in_app"] + [c for c in rule["notify"] if c != "in_app"]:
            field = {"sms": "phone", "whatsapp": "phone", "email": "email"}.get(ch)
            to = supervisor_id if field is None else (sup or {}).get(field)
            if ch == "email" and C.DEMO_ALERT_EMAIL and self.db.meta("data_class") == "synthetic":
                to = C.DEMO_ALERT_EMAIL
            self.db.run("INSERT INTO outbox(flag_id,channel,recipient_id,recipient,body,status,detail,ts_sim,ts_wall) VALUES(?,?,?,?,?,?,?,?,?)",
                        (flag_id, ch, supervisor_id, to, body, "pending", "not yet attempted", now, self.clock()))

    # ---- background worker
    def wake(self):
        """Tell the worker there is something to send. Does no I/O and takes no lock, so detection can call it freely."""
        self._wake_event.set()

    def start(self):
        if self._thread and self._thread.is_alive():
            return
        self._stop_event.clear()
        self._pool = ThreadPoolExecutor(max_workers=max(C.NOTIFY_WORKERS, 1), thread_name_prefix="alert-send")
        self._thread = threading.Thread(target=self._loop, name="alert-delivery", daemon=True)
        self._thread.start()

    def stop(self, timeout=5.0):
        """Stops taking new work. A send that is blocked in a gateway call is abandoned (the thread is a daemon); its row stays
        `pending` or `failed` and is sent again after the next start, which is the at-least-once behaviour."""
        self._stop_event.set()
        self._wake_event.set()
        t, self._thread = self._thread, None
        if t:
            t.join(timeout)
        if self._pool:
            self._pool.shutdown(wait=False, cancel_futures=True)
            self._pool = None

    def _loop(self):
        while not self._stop_event.is_set():
            self._wake_event.clear()                       # before the pass, so a wake-up during it is not lost
            busy = False
            try:
                busy = self.deliver_due(parallel=True) >= C.NOTIFY_BATCH
            except Exception:
                log.exception("alert delivery pass failed; it will be tried again")
            if not busy:
                self._wake_event.wait(C.NOTIFY_POLL_SECONDS)

    # ---- delivery
    def _due_ids(self, limit):
        """Unsent alerts that may be attempted now: a first attempt at once, a retry once the interval has passed. Only to the
        flag's own supervisor, and only while the flag is OPEN or IN_REVIEW."""
        with self._claim_lock:
            busy = len(self._inflight)
        rows = self.db.all("SELECT o.id FROM outbox o JOIN flags f ON f.id=o.flag_id WHERE o.status IN ('pending','failed') "
                           "AND f.status IN ('OPEN','IN_REVIEW') AND o.recipient_id=f.supervisor_id "
                           "AND ((o.status='pending' AND o.detail='not yet attempted') OR o.ts_wall<=?) "
                           "ORDER BY o.ts_wall, o.id LIMIT ?", (self.clock() - C.NOTIFY_RETRY_SECONDS, limit + busy))
        return [r["id"] for r in rows]

    def deliver_due(self, parallel=False, limit=None):
        """One delivery pass. Returns how many alerts it attempted. The worker calls it with parallel=True; tests call it directly."""
        limit = limit or C.NOTIFY_BATCH
        ids = self._due_ids(limit)[:limit]
        pool = self._pool if parallel else None
        if pool:
            for f in [pool.submit(self._attempt, i) for i in ids]:
                try:
                    f.result()
                except Exception:
                    log.exception("alert delivery task failed")
        else:
            for i in ids:
                self._attempt(i)
        return len(ids)

    def _attempt(self, outbox_id):
        """Claim, send, record. The database lock is taken only by the two short database calls, never while sending."""
        with self._claim_lock:
            if outbox_id in self._inflight:
                return
            self._inflight.add(outbox_id)
        try:
            o = self.db.one("SELECT * FROM outbox WHERE id=?", (outbox_id,))
            if not o or o["status"] not in UNSENT:
                return
            try:
                if not o["recipient"]:
                    status, detail = "failed", "no contact on record"
                else:
                    status, detail = self._deliver(o["channel"], o["recipient"], o["body"], o["flag_id"],
                                                   skip_smtp=(o["detail"] or "").startswith("smtp sent"))
            except Exception as e:               # a fault here must stay visible and must not block the other alerts
                log.exception("alert %s for flag %s could not be delivered", outbox_id, o["flag_id"])
                status, detail = "failed", f"internal error: {type(e).__name__}"
            # the row is matched on more than its id, so a demo reset that reused the id cannot be marked by a late send
            self.db.run("UPDATE outbox SET status=?, detail=?, ts_wall=? WHERE id=? AND flag_id=? AND body=? "
                        "AND status IN ('pending','failed')", (status, detail, self.clock(), outbox_id, o["flag_id"], o["body"]))
        finally:
            with self._claim_lock:
                self._inflight.discard(outbox_id)

    def _deliver(self, channel, to, body, flag_id, skip_smtp=False):
        if channel == "in_app":
            return "delivered", "shown in dashboard"
        status, detail = ("sent", "smtp") if skip_smtp else ("simulated", "no gateway configured")
        if channel == "email" and C.SMTP_HOST and not skip_smtp:
            try:
                m = EmailMessage()
                m["Subject"], m["From"], m["To"] = f"[Niramaya] signal #{flag_id}", C.SMTP_FROM or C.SMTP_USER, to
                m.set_content(body)
                with smtplib.SMTP(C.SMTP_HOST, C.SMTP_PORT, timeout=10) as s:
                    # smtplib's default STARTTLS context does NOT verify the server certificate; ask for a verifying one.
                    s.starttls(context=ssl.create_default_context())
                    if C.SMTP_USER:
                        s.login(C.SMTP_USER, C.SMTP_PASSWORD)
                    s.send_message(m)
                status, detail = "sent", "smtp"
            except Exception as e:  # never let alerting break detection
                status, detail = "failed", f"smtp: {type(e).__name__}"      # class only: the message can name internal hosts
        if C.ALERT_WEBHOOK_URL:
            try:
                if not C.ALERT_WEBHOOK_URL.lower().startswith(("https://", "http://")):
                    raise ValueError("unsupported scheme")       # urlopen would also follow file:// and ftp://
                req = urllib.request.Request(C.ALERT_WEBHOOK_URL, method="POST",
                                             data=json.dumps({"channel": channel, "to": to, "text": body}).encode(),
                                             headers={"Content-Type": "application/json"})
                urllib.request.urlopen(req, timeout=5).read()
                status, detail = "sent", "webhook"
            except Exception as e:
                smtp_done = skip_smtp or (status, detail) == ("sent", "smtp")     # remembered, so a retry does not mail twice
                status, detail = "failed", ("smtp sent; " if smtp_done else "") + f"webhook: {type(e).__name__}"
        return status, detail
