"""Alert routing. Every alert goes only to the responsible supervisor of the worker's team.
Channels: in_app (always), sms / whatsapp / email. Delivery adapters:
  - always writes the message to the outbox (visible in the 'Phone' view for demos),
  - email is really sent if SMTP_* env vars are set,
  - any channel is also POSTed to ALERT_WEBHOOK_URL if set (bridge to Slack/Telegram/WhatsApp gateway/n8n).
With neither configured, sms/whatsapp/email are SIMULATED and marked as such.

The outbox row is written as `pending` together with its flag, then delivered. A row left `pending` (interrupted) or `failed` is
retried while the flag still awaits review; any other status is final and never sent again. Delivery is at-least-once: a gateway
that accepts a message but times out, or a crash between sending and recording, can lead to one repeat."""
import json
import logging
import smtplib
import ssl
import time
import urllib.request
from email.message import EmailMessage

from . import config as C
from .db import Db

log = logging.getLogger("anomaly.alerts")
UNSENT = ("pending", "failed")
RETRY_BATCH = 3          # sending happens inside detection, so a dead gateway must not stall it for long


class Notifier:
    def __init__(self, db: Db, clock=time.time):
        self.db = db
        self.clock = clock

    def queue(self, flag_id, rule, supervisor_id, now):
        """Record what has to be sent. Sends nothing; the engine calls it inside the transaction that stores the flag."""
        sup = self.db.one("SELECT * FROM users WHERE id=?", (supervisor_id,))
        flag = self.db.one("SELECT * FROM flags WHERE id=?", (flag_id,))
        link = f"{C.PUBLIC_BASE_URL}/#flag-{flag_id}"
        body = (f"[Niramaya] {flag['severity']} signal #{flag_id}: {flag['title']}. "
                f"Worker {flag['worker_id']}. Please review - this is a signal to check, not a finding. {link}")
        for ch in ["in_app"] + [c for c in rule["notify"] if c != "in_app"]:
            field = {"sms": "phone", "whatsapp": "phone", "email": "email"}.get(ch)
            to = supervisor_id if field is None else (sup or {}).get(field)
            self.db.run("INSERT INTO outbox(flag_id,channel,recipient_id,recipient,body,status,detail,ts_sim,ts_wall) VALUES(?,?,?,?,?,?,?,?,?)",
                        (flag_id, ch, supervisor_id, to, body, "pending", "not yet attempted", now, self.clock()))

    def send_flag(self, flag_id):
        """First delivery of a flag's queued alerts."""
        for r in self.db.all("SELECT id FROM outbox WHERE flag_id=? AND status='pending' ORDER BY id", (flag_id,)):
            self._attempt(r["id"])

    def retry(self):
        """Retry unsent alerts whose last attempt is old enough: only to the flag's own supervisor, and only while the flag is
        OPEN or IN_REVIEW."""
        due = self.db.all("SELECT o.id FROM outbox o JOIN flags f ON f.id=o.flag_id WHERE o.status IN ('pending','failed') "
                          "AND f.status IN ('OPEN','IN_REVIEW') AND o.recipient_id=f.supervisor_id AND o.ts_wall<=? "
                          "ORDER BY o.ts_wall, o.id LIMIT ?", (self.clock() - C.NOTIFY_RETRY_SECONDS, RETRY_BATCH))
        for r in due:
            self._attempt(r["id"])

    def _attempt(self, outbox_id):
        with self.db.lock:                       # check, send and record as one step, so two threads cannot both send it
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
            self.db.run("UPDATE outbox SET status=?, detail=?, ts_wall=? WHERE id=?", (status, detail, self.clock(), outbox_id))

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
