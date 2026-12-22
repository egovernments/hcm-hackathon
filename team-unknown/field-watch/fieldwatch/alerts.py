"""Alert dispatch. Each flag goes only to its responsible supervisor.

The channel is pluggable: `Channel.send(to, subject, body)`. The demo channel writes
.txt "emails" to an outbox folder (no SMTP needed). Telegram/WhatsApp/SMS channels
implement the same method. Alert text is the neutral flag message, never an accusation.
"""
from pathlib import Path


class Channel:
    name = "base"

    def send(self, to: str, subject: str, body: str, flag_id: str) -> str:
        raise NotImplementedError


class OutboxEmail(Channel):
    name = "email-outbox"

    def __init__(self, outbox):
        self.outbox = Path(outbox)
        self.outbox.mkdir(parents=True, exist_ok=True)

    def send(self, to, subject, body, flag_id):
        p = self.outbox / f"{flag_id}.txt"
        p.write_text(f"To: {to}\nSubject: {subject}\n\n{body}\n")
        return str(p)


def dispatch(store, ds, channel: Channel, min_severity=("high", "medium")):
    sups = ds.supervisors.set_index("supervisor_id")
    sent = []
    for f in store.flags():
        if f["notify"] != "supervisor" or f["severity"] not in min_severity:
            continue
        sup = sups.loc[f["supervisor_id"]]
        body = (f"{f['message']}\n\nTeam {f['team_id']} · rule {f['rule_id']} · "
                f"severity {f['severity']}\nOpen the flag to review, validate, act or dismiss.")
        sent.append((f["flag_id"], sup["email"],
                     channel.send(sup["email"], f"[{f['severity'].upper()}] {f['title']}",
                                  body, f["flag_id"])))
    return sent
