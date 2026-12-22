"""SQLite store for flags and the audit trail (stdlib only)."""
import json
import sqlite3

SCHEMA = """
CREATE TABLE IF NOT EXISTS flags(
  flag_id TEXT PRIMARY KEY, rule_id TEXT, rule_version INTEGER, "check" TEXT, severity TEXT,
  subject_type TEXT, subject_id TEXT, worker_id TEXT, team_id TEXT, supervisor_id TEXT,
  event_ts INTEGER, detected_ts INTEGER, status TEXT, title TEXT, message TEXT,
  metric REAL, threshold REAL, unit TEXT, evidence TEXT, notify TEXT, closed_ts INTEGER);
CREATE TABLE IF NOT EXISTS audit(
  id INTEGER PRIMARY KEY AUTOINCREMENT, flag_id TEXT, ts INTEGER, actor TEXT,
  from_status TEXT, to_status TEXT, note TEXT, reason TEXT);
CREATE INDEX IF NOT EXISTS ix_audit_flag ON audit(flag_id);
"""


class Store:
    def __init__(self, path=":memory:"):
        self.db = sqlite3.connect(path)
        self.db.row_factory = sqlite3.Row
        self.db.executescript(SCHEMA)

    def add_flag(self, f: dict):
        f = dict(f, evidence=json.dumps(f["evidence"]))
        cols = ",".join(f'"{k}"' for k in f)
        self.db.execute(f"INSERT INTO flags({cols}) VALUES({','.join('?' * len(f))})",
                        list(f.values()))
        self.db.commit()

    def flag(self, flag_id):
        r = self.db.execute("SELECT * FROM flags WHERE flag_id=?", (flag_id,)).fetchone()
        if r is None:
            raise KeyError(flag_id)
        d = dict(r)
        d["evidence"] = json.loads(d["evidence"])
        return d

    def flags(self, supervisor_id=None, status=None):
        q, a = "SELECT flag_id FROM flags WHERE 1=1", []
        if supervisor_id:
            q += " AND supervisor_id=?"
            a.append(supervisor_id)
        if status:
            q += " AND status=?"
            a.append(status)
        q += " ORDER BY detected_ts"
        return [self.flag(r[0]) for r in self.db.execute(q, a)]

    def set_status(self, flag_id, status, closed_ts=None):
        self.db.execute("UPDATE flags SET status=?, closed_ts=COALESCE(?, closed_ts) WHERE flag_id=?",
                        (status, closed_ts, flag_id))

    def add_audit(self, flag_id, ts, actor, frm, to, note="", reason=None):
        self.db.execute(
            "INSERT INTO audit(flag_id,ts,actor,from_status,to_status,note,reason) VALUES(?,?,?,?,?,?,?)",
            (flag_id, ts, actor, frm, to, note, reason))
        self.db.commit()

    def audit(self, flag_id=None):
        q, a = "SELECT * FROM audit", []
        if flag_id:
            q += " WHERE flag_id=?"
            a.append(flag_id)
        return [dict(r) for r in self.db.execute(q + " ORDER BY id", a)]
