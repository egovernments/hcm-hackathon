"""The store: runs, recommendations, decisions, plan changes and plan versions. SQLite, one file."""
import json
import sqlite3
from contextlib import closing
from datetime import datetime, timezone

SCHEMA = """
CREATE TABLE IF NOT EXISTS run (
  id INTEGER PRIMARY KEY AUTOINCREMENT, day INTEGER NOT NULL, run_no INTEGER NOT NULL, at TEXT NOT NULL,
  include_late INTEGER NOT NULL, source TEXT NOT NULL, rules_version INTEGER NOT NULL, facts TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS recommendation (
  run_id INTEGER NOT NULL, key TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (run_id, key));
CREATE TABLE IF NOT EXISTS own_recommendation (
  day INTEGER NOT NULL, key TEXT NOT NULL, at TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (day, key));
CREATE TABLE IF NOT EXISTS decision (
  day INTEGER NOT NULL, key TEXT NOT NULL, action INTEGER NOT NULL, note TEXT NOT NULL, at TEXT NOT NULL,
  PRIMARY KEY (day, key));
CREATE TABLE IF NOT EXISTS plan_change (day INTEGER PRIMARY KEY, at TEXT NOT NULL, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS plan_version (
  day INTEGER NOT NULL, version INTEGER NOT NULL, at TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (day, version));
"""


def _now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class Store:
    """Opens a connection for each call, so it is safe to use from the server's threads."""

    def __init__(self, path):
        self.path = str(path)
        with closing(self._open()) as c, c:
            c.executescript(SCHEMA)

    def _open(self):
        c = sqlite3.connect(self.path, timeout=10)
        c.row_factory = sqlite3.Row
        return c

    def _write(self, sql, args=()):
        with closing(self._open()) as c, c:
            return c.execute(sql, args).lastrowid

    def _rows(self, sql, args=()):
        with closing(self._open()) as c:
            return c.execute(sql, args).fetchall()

    # runs
    def add_run(self, day, facts, recs, rules_version, include_late=False):
        with closing(self._open()) as c, c:
            n = c.execute("SELECT COALESCE(MAX(run_no), 0) + 1 FROM run WHERE day = ?", (day,)).fetchone()[0]
            rid = c.execute("INSERT INTO run (day, run_no, at, include_late, source, rules_version, facts) VALUES (?,?,?,?,?,?,?)",
                            (day, n, _now(), int(include_late), facts["source"], rules_version, json.dumps(facts))).lastrowid
            c.executemany("INSERT INTO recommendation (run_id, key, body) VALUES (?,?,?)",
                          [(rid, r["key"], json.dumps(r)) for r in recs])
        return n

    def latest_run(self, day):
        rows = self._rows("SELECT * FROM run WHERE day = ? ORDER BY run_no DESC LIMIT 1", (day,))
        if not rows:
            return None
        r = rows[0]
        recs = [json.loads(x["body"]) for x in self._rows("SELECT body FROM recommendation WHERE run_id = ? ORDER BY rowid", (r["id"],))]
        return dict(run_no=r["run_no"], at=r["at"], include_late=bool(r["include_late"]), source=r["source"],
                    rules_version=r["rules_version"], facts=json.loads(r["facts"]), recommendations=recs)

    # own recommendations
    def add_own(self, day, rec):
        n = self._rows("SELECT COUNT(*) FROM own_recommendation WHERE day = ?", (day,))[0][0] + 1
        rec = dict(rec, key=f"own:{n}")
        self._write("INSERT INTO own_recommendation (day, key, at, body) VALUES (?,?,?,?)", (day, rec["key"], _now(), json.dumps(rec)))
        return rec

    def own(self, day):
        return [json.loads(x["body"]) for x in self._rows("SELECT body FROM own_recommendation WHERE day = ? ORDER BY rowid", (day,))]

    # decisions
    def decide(self, day, key, action, note=""):
        self._write("INSERT INTO decision (day, key, action, note, at) VALUES (?,?,?,?,?) "
                    "ON CONFLICT(day, key) DO UPDATE SET action = excluded.action, note = excluded.note, at = excluded.at",
                    (day, key, action, note, _now()))

    def undo(self, day, key):
        self._write("DELETE FROM decision WHERE day = ? AND key = ?", (day, key))

    def decisions(self, day):
        return {x["key"]: dict(action=x["action"], note=x["note"], at=x["at"])
                for x in self._rows("SELECT * FROM decision WHERE day = ?", (day,))}

    # plan
    def set_changes(self, day, changes):
        self._write("INSERT INTO plan_change (day, at, body) VALUES (?,?,?) "
                    "ON CONFLICT(day) DO UPDATE SET at = excluded.at, body = excluded.body", (day, _now(), json.dumps(changes)))

    def changes(self, day):
        rows = self._rows("SELECT body FROM plan_change WHERE day = ?", (day,))
        return json.loads(rows[0]["body"]) if rows else dict(adjust={}, moves=[])

    def add_version(self, day, body):
        with closing(self._open()) as c, c:
            v = c.execute("SELECT COALESCE(MAX(version), 0) + 1 FROM plan_version WHERE day = ?", (day,)).fetchone()[0]
            c.execute("INSERT INTO plan_version (day, version, at, body) VALUES (?,?,?,?)", (day, v, _now(), json.dumps(body)))
        return v

    def versions(self, day):
        return [dict(version=x["version"], at=x["at"], **json.loads(x["body"]))
                for x in self._rows("SELECT * FROM plan_version WHERE day = ? ORDER BY version", (day,))]
