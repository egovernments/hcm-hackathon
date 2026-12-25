"""The store: runs, recommendations, decisions, plan changes and versions, each day's target and result, extensions, notices. SQLite, one file."""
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
  run_no INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, key));
CREATE TABLE IF NOT EXISTS plan_change (day INTEGER PRIMARY KEY, at TEXT NOT NULL, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS plan_version (
  day INTEGER NOT NULL, version INTEGER NOT NULL, at TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (day, version));
CREATE TABLE IF NOT EXISTS rule_setting (
  campaign TEXT NOT NULL, rule_id TEXT NOT NULL, enabled INTEGER NOT NULL, thresholds TEXT NOT NULL, at TEXT NOT NULL,
  changed_by TEXT NOT NULL DEFAULT '', PRIMARY KEY (campaign, rule_id));
CREATE TABLE IF NOT EXISTS alert (
  day INTEGER NOT NULL, key TEXT NOT NULL, hour INTEGER NOT NULL, at TEXT NOT NULL, body TEXT NOT NULL,
  seen INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, key));
CREATE TABLE IF NOT EXISTS type_setting (
  campaign_type TEXT NOT NULL, rule_id TEXT NOT NULL, included INTEGER NOT NULL, thresholds TEXT NOT NULL, at TEXT NOT NULL,
  changed_by TEXT NOT NULL DEFAULT '', PRIMARY KEY (campaign_type, rule_id));
CREATE TABLE IF NOT EXISTS campaign_type_added (
  key TEXT PRIMARY KEY, name TEXT NOT NULL, at TEXT NOT NULL, added_by TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS day_ledger (
  day INTEGER NOT NULL, team TEXT NOT NULL, planned INTEGER NOT NULL, target INTEGER NOT NULL, achieved INTEGER NOT NULL,
  basis TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (day, team));
CREATE TABLE IF NOT EXISTS extension (
  id INTEGER PRIMARY KEY AUTOINCREMENT, day INTEGER NOT NULL, extra_days INTEGER NOT NULL, total_days INTEGER NOT NULL,
  at TEXT NOT NULL, extended_by TEXT NOT NULL DEFAULT '', body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS notice (
  id INTEGER PRIMARY KEY AUTOINCREMENT, day INTEGER NOT NULL, version INTEGER NOT NULL, to_kind TEXT NOT NULL, to_id TEXT NOT NULL,
  at TEXT NOT NULL, body TEXT NOT NULL, seen INTEGER NOT NULL DEFAULT 0);
"""


def _now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class Store:
    """Opens a connection for each call, so it is safe to use from the server's threads."""

    def __init__(self, path):
        self.path = str(path)
        with closing(self._open()) as c, c:
            c.executescript(SCHEMA)
            if "decided_by" not in [r["name"] for r in c.execute("PRAGMA table_info(decision)")]:  # stores made before sign-in
                c.execute("ALTER TABLE decision ADD COLUMN decided_by TEXT NOT NULL DEFAULT ''")
            if "run_no" not in [r["name"] for r in c.execute("PRAGMA table_info(decision)")]:  # stores made before follow-up
                c.execute("ALTER TABLE decision ADD COLUMN run_no INTEGER NOT NULL DEFAULT 0")
            if "label" not in [r["name"] for r in c.execute("PRAGMA table_info(decision)")]:  # what the chosen action was called
                c.execute("ALTER TABLE decision ADD COLUMN label TEXT NOT NULL DEFAULT ''")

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

    def earlier_recommendation(self, day, key):
        """A recommendation as it was in the latest run of the day that held it. Used once a later run no longer raises it."""
        rows = self._rows("SELECT r.body FROM recommendation r JOIN run ON run.id = r.run_id "
                          "WHERE run.day = ? AND r.key = ? ORDER BY run.run_no DESC LIMIT 1", (day, key))
        return json.loads(rows[0]["body"]) if rows else None

    def reset(self, day):
        """Forget everything stored for a day. For starting a demo again on sample data."""
        with closing(self._open()) as c, c:
            c.execute("DELETE FROM recommendation WHERE run_id IN (SELECT id FROM run WHERE day = ?)", (day,))
            for table in ("run", "own_recommendation", "decision", "plan_change", "plan_version", "alert", "day_ledger", "extension", "notice"):
                c.execute(f"DELETE FROM {table} WHERE day = ?", (day,))  # noqa: S608 - table names are fixed above

    def earlier_days(self, day, key):
        """The days before this one whose latest run raised the same risk, oldest first."""
        return [x["day"] for x in self._rows(
            "SELECT run.day FROM recommendation r JOIN run ON run.id = r.run_id WHERE run.day < ? AND r.key = ? "
            "AND run.run_no = (SELECT MAX(run_no) FROM run r2 WHERE r2.day = run.day) ORDER BY run.day", (day, key))]

    # own recommendations
    def add_own(self, day, rec):
        used = [int(x["key"].split(":")[1]) for x in self._rows("SELECT key FROM own_recommendation WHERE day = ?", (day,))]
        n = max(used, default=0) + 1  # a removed one does not free its number
        rec = dict(rec, key=f"own:{n}")
        self._write("INSERT INTO own_recommendation (day, key, at, body) VALUES (?,?,?,?)", (day, rec["key"], _now(), json.dumps(rec)))
        return rec

    def remove_own(self, day, key):
        with closing(self._open()) as c, c:
            found = c.execute("DELETE FROM own_recommendation WHERE day = ? AND key = ?", (day, key)).rowcount
            c.execute("DELETE FROM decision WHERE day = ? AND key = ?", (day, key))
        return found == 1

    def own(self, day):
        return [json.loads(x["body"]) for x in self._rows("SELECT body FROM own_recommendation WHERE day = ? ORDER BY rowid", (day,))]

    # decisions
    def decide(self, day, key, action, note="", run_no=0, by="", label=""):
        """run_no is the run the supervisor was looking at. The follow-up check compares it with later runs.
        label is what the chosen action was called then: a later run may offer other actions under the same number."""
        self._write("INSERT INTO decision (day, key, action, note, at, run_no, decided_by, label) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(day, key) DO UPDATE SET "
                    "action = excluded.action, note = excluded.note, at = excluded.at, run_no = excluded.run_no, decided_by = excluded.decided_by, "
                    "label = excluded.label", (day, key, action, note, _now(), run_no, by, label))

    def undo(self, day, key):
        self._write("DELETE FROM decision WHERE day = ? AND key = ?", (day, key))

    def decisions(self, day):
        return {x["key"]: dict(action=x["action"], note=x["note"], at=x["at"], run_no=x["run_no"], by=x["decided_by"], label=x["label"])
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

    # rule settings for one campaign
    def rule_settings(self, campaign):
        return {x["rule_id"]: dict(enabled=bool(x["enabled"]), thresholds=json.loads(x["thresholds"]), at=x["at"], by=x["changed_by"])
                for x in self._rows("SELECT * FROM rule_setting WHERE campaign = ?", (campaign,))}

    def set_rule_setting(self, campaign, rule_id, enabled, thresholds, by=""):
        self._write("INSERT INTO rule_setting (campaign, rule_id, enabled, thresholds, at, changed_by) VALUES (?,?,?,?,?,?) "
                    "ON CONFLICT(campaign, rule_id) DO UPDATE SET enabled = excluded.enabled, thresholds = excluded.thresholds, "
                    "at = excluded.at, changed_by = excluded.changed_by", (campaign, rule_id, int(enabled), json.dumps(thresholds), _now(), by))

    def reset_rule_settings(self, campaign, rule_id=None):
        """Back to the defaults of the campaign type: for one rule, or for all of them."""
        if rule_id is None:
            self._write("DELETE FROM rule_setting WHERE campaign = ?", (campaign,))
        else:
            self._write("DELETE FROM rule_setting WHERE campaign = ? AND rule_id = ?", (campaign, rule_id))

    # rule sets by campaign type, as the administrator set them
    def type_settings(self):
        out = {}
        for x in self._rows("SELECT * FROM type_setting"):
            out.setdefault(x["campaign_type"], {})[x["rule_id"]] = dict(
                included=bool(x["included"]), thresholds=json.loads(x["thresholds"]), at=x["at"], by=x["changed_by"])
        return out

    def set_type_settings(self, campaign_type, settings, by=""):
        """Replace the whole set of one type in one step: {rule id: {included, thresholds}}. Empty means the prepared set."""
        with closing(self._open()) as c, c:
            c.execute("DELETE FROM type_setting WHERE campaign_type = ?", (campaign_type,))
            c.executemany("INSERT INTO type_setting (campaign_type, rule_id, included, thresholds, at, changed_by) VALUES (?,?,?,?,?,?)",
                          [(campaign_type, rule_id, int(s["included"]), json.dumps(s["thresholds"]), _now(), by) for rule_id, s in settings.items()])

    def added_types(self):
        return {x["key"]: x["name"] for x in self._rows("SELECT key, name FROM campaign_type_added ORDER BY at, key")}

    def add_type(self, key, name, by=""):
        self._write("INSERT OR IGNORE INTO campaign_type_added (key, name, at, added_by) VALUES (?,?,?,?)", (key, name, _now(), by))

    # alerts raised by the hourly check
    def add_alert(self, day, hour, body):
        """Keep an alert once a day for each key. True when it is new."""
        with closing(self._open()) as c, c:
            cur = c.execute("INSERT OR IGNORE INTO alert (day, key, hour, at, body) VALUES (?,?,?,?,?)", (day, body["key"], hour, _now(), json.dumps(body)))
            return cur.rowcount == 1

    def alerts(self, day):
        return [dict(json.loads(x["body"]), at=x["at"], seen=bool(x["seen"]))
                for x in self._rows("SELECT * FROM alert WHERE day = ? ORDER BY hour DESC, rowid DESC", (day,))]

    def mark_alerts_seen(self, day):
        self._write("UPDATE alert SET seen = 1 WHERE day = ?", (day,))

    # each day's target and what was achieved, kept together
    def set_ledger(self, day, rows):
        """One row for each team: what the campaign planned, the target the team was given, and what it achieved."""
        with closing(self._open()) as c, c:
            c.executemany("INSERT INTO day_ledger (day, team, planned, target, achieved, basis, at) VALUES (?,?,?,?,?,?,?) "
                          "ON CONFLICT(day, team) DO UPDATE SET planned = excluded.planned, target = excluded.target, "
                          "achieved = excluded.achieved, basis = excluded.basis, at = excluded.at",
                          [(day, r["team"], r["planned"], r["target"], r["achieved"], r["basis"], _now()) for r in rows])

    def ledger(self):
        return [dict(day=x["day"], team=x["team"], planned=x["planned"], target=x["target"], achieved=x["achieved"], basis=x["basis"], at=x["at"])
                for x in self._rows("SELECT * FROM day_ledger ORDER BY day, team")]

    # extensions of the campaign
    def add_extension(self, day, extra_days, total_days, body, by=""):
        self._write("INSERT INTO extension (day, extra_days, total_days, at, extended_by, body) VALUES (?,?,?,?,?,?)",
                    (day, extra_days, total_days, _now(), by, json.dumps(body)))

    def extensions(self):
        return [dict(id=x["id"], day=x["day"], extra_days=x["extra_days"], total_days=x["total_days"], at=x["at"], by=x["extended_by"], **json.loads(x["body"]))
                for x in self._rows("SELECT * FROM extension ORDER BY id")]

    def extension_for(self, day):
        """The extension in force on a day: the latest one decided on that day or before it."""
        found = [e for e in self.extensions() if e["day"] <= day]
        return found[-1] if found else None

    def remove_extension(self, ext_id):
        self._write("DELETE FROM extension WHERE id = ?", (ext_id,))

    # notices sent when a plan is confirmed
    def add_notices(self, day, version, notices):
        with closing(self._open()) as c, c:
            c.executemany("INSERT INTO notice (day, version, to_kind, to_id, at, body) VALUES (?,?,?,?,?,?)",
                          [(day, version, n["to_kind"], n["to_id"], _now(), json.dumps(n["body"])) for n in notices])

    def drop_notices(self, day, own):
        """Remove the notices that carried one of the supervisor's own messages."""
        for x in self._rows("SELECT id, body FROM notice WHERE day = ?", (day,)):
            if json.loads(x["body"]).get("own") == own:
                self._write("DELETE FROM notice WHERE id = ?", (x["id"],))

    def notices(self, day):
        return [dict(json.loads(x["body"]), id=x["id"], version=x["version"], to_kind=x["to_kind"], to_id=x["to_id"], at=x["at"], seen=bool(x["seen"]))
                for x in self._rows("SELECT * FROM notice WHERE day = ? ORDER BY id DESC", (day,))]

    def mark_notices_seen(self, day, to_kind, to_id=None):
        if to_id is None:
            self._write("UPDATE notice SET seen = 1 WHERE day = ? AND to_kind = ?", (day, to_kind))
        else:
            self._write("UPDATE notice SET seen = 1 WHERE day = ? AND to_kind = ? AND to_id = ?", (day, to_kind, to_id))
