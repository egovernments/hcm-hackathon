import json
import sqlite3
import threading
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, name TEXT, role TEXT, phone TEXT, email TEXT);
CREATE TABLE IF NOT EXISTS teams(id TEXT PRIMARY KEY, name TEXT, supervisor_id TEXT, district TEXT);
CREATE TABLE IF NOT EXISTS workers(
  id TEXT PRIMARY KEY, team_id TEXT, role TEXT, area_name TEXT,
  area_lat REAL, area_lon REAL, area_radius_m REAL, households_assigned INTEGER);
CREATE TABLE IF NOT EXISTS households(id TEXT PRIMARY KEY, worker_id TEXT, lat REAL, lon REAL);
-- Full synthetic day, as the phones would produce it. Released to `events` at received_ts.
CREATE TABLE IF NOT EXISTS events_source(
  id INTEGER PRIMARY KEY, ts REAL, received_ts REAL, worker_id TEXT, kind TEXT,
  lat REAL, lon REAL, household_id TEXT, beneficiary_id TEXT, qty REAL, status TEXT, cycle INTEGER, extra TEXT);
CREATE INDEX IF NOT EXISTS ix_src_recv ON events_source(received_ts);
CREATE TABLE IF NOT EXISTS events(
  id INTEGER PRIMARY KEY, ts REAL, received_ts REAL, worker_id TEXT, kind TEXT,
  lat REAL, lon REAL, household_id TEXT, beneficiary_id TEXT, qty REAL, status TEXT, cycle INTEGER, extra TEXT);
CREATE INDEX IF NOT EXISTS ix_ev_w ON events(worker_id, kind, ts);
CREATE INDEX IF NOT EXISTS ix_ev_b ON events(beneficiary_id);
CREATE TABLE IF NOT EXISTS rules(
  id TEXT PRIMARY KEY, campaign_id TEXT, name TEXT, description TEXT, data_type TEXT,
  enabled INTEGER, severity TEXT, params TEXT, notify TEXT, acts_role TEXT,
  version INTEGER DEFAULT 1, updated_at REAL, updated_by TEXT);
CREATE TABLE IF NOT EXISTS flags(
  id INTEGER PRIMARY KEY AUTOINCREMENT, campaign_id TEXT, rule_id TEXT, worker_id TEXT, team_id TEXT,
  supervisor_id TEXT, severity TEXT, status TEXT, title TEXT, message TEXT,
  event_ts REAL, flagged_sim REAL, flagged_wall REAL, closed_sim REAL, closed_wall REAL,
  evidence TEXT, dedupe_key TEXT UNIQUE, lat REAL, lon REAL, rule_version INTEGER);
CREATE INDEX IF NOT EXISTS ix_flags_sup ON flags(supervisor_id, status);
CREATE TABLE IF NOT EXISTS audit(
  id INTEGER PRIMARY KEY AUTOINCREMENT, flag_id INTEGER, ts_sim REAL, ts_wall REAL,
  actor TEXT, actor_role TEXT, action TEXT, from_status TEXT, to_status TEXT, note TEXT);
CREATE INDEX IF NOT EXISTS ix_audit_flag ON audit(flag_id);
CREATE TABLE IF NOT EXISTS dismissals(
  id INTEGER PRIMARY KEY AUTOINCREMENT, flag_id INTEGER, rule_id TEXT, reason_code TEXT, note TEXT,
  actor TEXT, ts_sim REAL, ts_wall REAL, evidence TEXT);
CREATE TABLE IF NOT EXISTS outbox(
  id INTEGER PRIMARY KEY AUTOINCREMENT, flag_id INTEGER, channel TEXT, recipient_id TEXT, recipient TEXT,
  body TEXT, status TEXT, detail TEXT, ts_sim REAL, ts_wall REAL);
CREATE TABLE IF NOT EXISTS planted(
  id INTEGER PRIMARY KEY, rule_id TEXT, worker_id TEXT, label TEXT, is_decoy INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS config_audit(
  id INTEGER PRIMARY KEY AUTOINCREMENT, rule_id TEXT, ts_sim REAL, ts_wall REAL, actor TEXT,
  before TEXT, after TEXT, effect TEXT);
-- One row per investigation attempt on a flag; never updated in place. A new run adds the next version.
-- Stage 1 stores the evidence pack only (source='evidence'); later stages add the analysis in `result`.
CREATE TABLE IF NOT EXISTS investigations(
  id INTEGER PRIMARY KEY AUTOINCREMENT, flag_id INTEGER NOT NULL, version INTEGER NOT NULL,
  status TEXT NOT NULL, source TEXT, model TEXT, prompt_version TEXT,
  pack TEXT, result TEXT, fallback_reason TEXT, tokens INTEGER, latency_ms INTEGER,
  created_sim REAL, created_wall REAL, UNIQUE(flag_id, version));
CREATE INDEX IF NOT EXISTS ix_inv_flag ON investigations(flag_id);
CREATE TABLE IF NOT EXISTS access_log(
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts_wall REAL, actor TEXT, what TEXT, target TEXT);
"""

TABLES = [
    "users", "teams", "workers", "households", "events_source", "events", "rules", "flags",
    "audit", "dismissals", "outbox", "planted", "config_audit", "access_log", "investigations",
]


class Db:
    def __init__(self, path: str):
        self.path = path
        if path != ":memory:":
            Path(path).parent.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()
        self.conn = sqlite3.connect(path, check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA journal_mode=WAL" if path != ":memory:" else "PRAGMA journal_mode=MEMORY")
        self.conn.executescript(SCHEMA)

    def wipe(self):
        with self.lock:
            for t in TABLES:
                self.conn.execute(f"DELETE FROM {t}")
            self.conn.execute("DELETE FROM sqlite_sequence")
            self.conn.commit()

    def all(self, sql, args=()):
        with self.lock:
            return [dict(r) for r in self.conn.execute(sql, args).fetchall()]

    def one(self, sql, args=()):
        with self.lock:
            r = self.conn.execute(sql, args).fetchone()
            return dict(r) if r else None

    def run(self, sql, args=()):
        with self.lock:
            cur = self.conn.execute(sql, args)
            self.conn.commit()
            return cur

    def many(self, sql, rows):
        with self.lock:
            self.conn.executemany(sql, rows)
            self.conn.commit()


def jd(o):
    return json.dumps(o, separators=(",", ":"))


def jl(s):
    return json.loads(s) if s else None
