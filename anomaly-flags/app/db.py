import json
import logging
import sqlite3
import threading
from contextlib import contextmanager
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
CREATE INDEX IF NOT EXISTS ix_src_same ON events_source(worker_id, kind, ts);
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
-- Provenance of this database. `data_class` = 'synthetic' is written only by the demo seeder; a demo reset is refused on any
-- database without it, so a database of unknown or real origin can never be wiped by the demo controls.
CREATE TABLE IF NOT EXISTS app_meta(key TEXT PRIMARY KEY, value TEXT);
"""

log = logging.getLogger("anomaly.db")

DATA_TABLES = [
    "users", "teams", "workers", "households", "events_source", "events", "rules", "flags",
    "audit", "dismissals", "outbox", "planted", "config_audit", "access_log", "investigations",
]
TABLES = DATA_TABLES + ["app_meta"]       # what wipe() clears


# Provenance of a database, from `provenance()`. Only EMPTY and SYNTHETIC may ever be seeded; only SYNTHETIC may be reset.
EMPTY = "empty"            # no application rows and no metadata at all
SYNTHETIC = "synthetic"    # data_class is exactly 'synthetic' (with or without rows)
UNMARKED = "unmarked"      # application rows but no metadata: made by an earlier version, origin unknown
FOREIGN = "foreign"        # any other metadata: another data_class, an unexpected key, a NULL or non-text value
KNOWN_META_KEYS = {"data_class"}


class ProvenanceError(Exception):
    """The database's provenance forbids the operation (seeding or resetting). Nothing was changed."""


class Db:
    def __init__(self, path: str):
        self.path = path
        if path != ":memory:":
            Path(path).parent.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()
        self._tx = False
        self.conn = sqlite3.connect(path, check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA journal_mode=WAL" if path != ":memory:" else "PRAGMA journal_mode=MEMORY")
        self.conn.executescript(SCHEMA)

    @contextmanager
    def transaction(self):
        """Everything inside is ONE transaction: it commits only if the block finishes, and any exception rolls all of it back.
        The database lock is held throughout, so no other thread sees the intermediate state. A nested use joins the outer one."""
        with self.lock:
            if self._tx:
                yield
                return
            self._tx = True
            try:
                try:
                    yield
                    self.conn.commit()          # a failing COMMIT is inside this try, so it is rolled back like any other failure
                except BaseException:
                    try:
                        self.conn.rollback()
                    except Exception:           # never mask the original error with a rollback error
                        log.critical("rollback failed after an aborted transaction", exc_info=True)
                    raise
            finally:
                self._tx = False

    def in_tx(self):
        """True if the CALLING thread is inside transaction() (the lock is re-entrant, so another thread's transaction is waited for,
        never mistaken for ours)."""
        with self.lock:
            return self._tx

    def _commit(self):
        if not self._tx:                  # inside transaction() the commit is deferred to its end
            self.conn.commit()

    def _abort(self):
        """A failed write outside transaction(): SQLite has already opened an implicit transaction, and it would stay open
        (holding the write lock against every other process) and be committed by the next unrelated write. Roll it back.
        Inside transaction() the block's own handler does this."""
        if not self._tx:
            try:
                self.conn.rollback()
            except Exception:
                log.critical("rollback failed after a failed write", exc_info=True)

    def has_data(self):
        """True if ANY application table holds a row. The tables are found in the database itself, not from a fixed list, so a table
        this code does not know about still counts: a database is 'empty' only when every table except the provenance
        metadata is empty."""
        with self.lock:
            names = [r[0] for r in self.conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name != 'app_meta'")]
            return any(self.conn.execute('SELECT 1 FROM "' + n.replace('"', '""') + '" LIMIT 1').fetchone() for n in names)

    def meta(self, key):
        r = self.one("SELECT value FROM app_meta WHERE key=?", (key,))
        return r["value"] if r else None

    def provenance(self):
        """(kind, detail). Fails closed: anything other than no metadata, or exactly data_class='synthetic', is FOREIGN."""
        with self.lock:
            rows = self.conn.execute("SELECT key, value FROM app_meta").fetchall()
            has = self.has_data()
        meta = {r["key"]: r["value"] for r in rows}
        extra = sorted(set(meta) - KNOWN_META_KEYS)
        if extra:
            return FOREIGN, "unexpected metadata: " + ", ".join(repr(k)[:40] for k in extra[:5])
        if "data_class" in meta:
            v = meta["data_class"]
            if isinstance(v, str) and v == "synthetic":
                return SYNTHETIC, ""
            return FOREIGN, f"data_class is {v!r:.40}, not 'synthetic'"
        return (UNMARKED, "records but no provenance") if has else (EMPTY, "")

    def init_meta(self, key, value):
        """Insert-only: writes the key if absent, does nothing if it already has the same value, and REFUSES to change a value."""
        with self.transaction():                # standalone: commits, or rolls back on refusal (no open transaction left); nested: joins
            cur = self.conn.execute("INSERT INTO app_meta(key,value) VALUES(?,?) ON CONFLICT(key) DO NOTHING", (key, value))
            if cur.rowcount == 0 and self.conn.execute("SELECT value FROM app_meta WHERE key=?", (key,)).fetchone()["value"] != value:
                raise ProvenanceError(f"metadata {key!r} already holds a different value and is not overwritten")

    def wipe(self):
        """DESTROYS every application record. Only seed(wipe=True), after its provenance check, may call this, and ONLY inside
        transaction(): called anywhere else it refuses before deleting anything."""
        with self.lock:
            if not self._tx:
                raise RuntimeError("Db.wipe() may only run inside Db.transaction(); nothing was deleted")
            for t in TABLES:
                self.conn.execute(f"DELETE FROM {t}")
            self.conn.execute("DELETE FROM sqlite_sequence")

    def all(self, sql, args=()):
        with self.lock:
            return [dict(r) for r in self.conn.execute(sql, args).fetchall()]

    def one(self, sql, args=()):
        with self.lock:
            r = self.conn.execute(sql, args).fetchone()
            return dict(r) if r else None

    def run(self, sql, args=()):
        with self.lock:
            try:
                cur = self.conn.execute(sql, args)
                self._commit()
                return cur
            except BaseException:
                self._abort()
                raise

    def many(self, sql, rows):
        with self.lock:
            try:
                self.conn.executemany(sql, rows)
                self._commit()
            except BaseException:
                self._abort()
                raise


def jd(o):
    return json.dumps(o, separators=(",", ":"))


def jl(s):
    return json.loads(s) if s else None
