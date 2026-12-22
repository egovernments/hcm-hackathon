"""Alert routing. Every alert goes only to the responsible supervisor of the worker's team.
Channels: in_app (always), sms / whatsapp / email. Delivery adapters:
  - always writes the message to the outbox (visible in the 'Phone' view for demos),
  - email is really sent if SMTP_* env vars are set,
  - any channel is also POSTed to ALERT_WEBHOOK_URL if set (bridge to Slack/Telegram/WhatsApp gateway/n8n).
With neither configured, sms/whatsapp/email are SIMULATED and marked as such."""
import json
import smtplib
import ssl
import time
import urllib.request
from email.message import EmailMessage

from . import config as C
from .db import Db


class Notifier:
    def __init__(self, db: Db):
        self.db = db

    def notify(self, flag_id, rule, supervisor_id, now):
        sup = self.db.one("SELECT * FROM users WHERE id=?", (supervisor_id,))
        flag = self.db.one("SELECT * FROM flags WHERE id=?", (flag_id,))
        link = f"{C.PUBLIC_BASE_URL}/#flag-{flag_id}"
        body = (f"[Niramaya] {flag['severity']} signal #{flag_id}: {flag['title']}. "
                f"Worker {flag['worker_id']}. Please review - this is a signal to check, not a finding. {link}")
        for ch in ["in_app"] + [c for c in rule["notify"] if c != "in_app"]:
            to = {"sms": sup["phone"], "whatsapp": sup["phone"], "email": sup["email"]}.get(ch, supervisor_id)
            status, detail = self._deliver(ch, to, body, flag_id)
            self.db.run("INSERT INTO outbox(flag_id,channel,recipient_id,recipient,body,status,detail,ts_sim,ts_wall) VALUES(?,?,?,?,?,?,?,?,?)",
                        (flag_id, ch, supervisor_id, to, body, status, detail, now, time.time()))

    def _deliver(self, channel, to, body, flag_id):
        if channel == "in_app":
            return "delivered", "shown in dashboard"
        status, detail = "simulated", "no gateway configured"
        if channel == "email" and C.SMTP_HOST:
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
                status, detail = "failed", f"webhook: {type(e).__name__}"
        return status, detail
