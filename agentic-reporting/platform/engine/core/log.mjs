// The event log: append only, chained by hashes, in SQLite. Everything in here is synchronous: an append is stored when it returns, and a killed process loses nothing.
// It has also reached the disk itself, so that a power cut takes nothing, except for the engine's own steps in OWN_STEPS below.
import { DatabaseSync } from "node:sqlite";
import { EventError, check, freeText, hashOf, newId } from "./event.mjs";

// `body` is the event itself; the other columns are worked out from it, so nothing can disagree with it.
const from = (k) => `${k} TEXT GENERATED ALWAYS AS (json_extract(body, '$.${k}')) VIRTUAL`;
const SCHEMA = `
CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT NOT NULL CHECK (json_valid(body)),
  ${["id", "type", "at", "recorded_at", "source", "key", "place", "chain"].map(from).join(", ")},
  run INTEGER GENERATED ALWAYS AS (json_extract(body, '$.run')) VIRTUAL);
CREATE UNIQUE INDEX IF NOT EXISTS event_id ON events (id);
CREATE UNIQUE INDEX IF NOT EXISTS event_key ON events (run, source, key);
CREATE INDEX IF NOT EXISTS event_type ON events (type, seq);
CREATE TABLE IF NOT EXISTS stories (chain TEXT NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY (chain, seq)) WITHOUT ROWID;
CREATE TRIGGER IF NOT EXISTS events_no_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT, 'the event log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS events_no_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT, 'the event log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS events_only_at_end BEFORE INSERT ON events WHEN EXISTS (SELECT 1 FROM events WHERE seq >= NEW.seq)
  BEGIN SELECT RAISE(ABORT, 'the event log is append-only'); END;
CREATE TABLE IF NOT EXISTS positions (name TEXT PRIMARY KEY, seq INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, retry_at INTEGER, error TEXT);
CREATE TABLE IF NOT EXISTS parked (name TEXT NOT NULL, seq INTEGER NOT NULL, tries INTEGER NOT NULL, error TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (name, seq));`;
/**
 * What the engine works out by itself, and works out again if it is missing. One of these alone doesn't wait for the disk. Everything else does: what comes in, what is
 * asked of a person or decided by one, what is sent, and any type not named here. SQLite writes in one order, and a write that waits takes everything before it along.
 * So a power cut can only take the last own steps, never one that something later in the log rests on.
 */
export const OWN_STEPS = new Set(["rule.matched", "rule.skipped", "agent.called", "agent.answered", "agent.failed", "action.proposed", "action.logged_only", "engine.heartbeat"]);
const START = "0".repeat(64);
const unknownCause = (id) => { throw new EventError("UNKNOWN_CAUSE", `The cause ${id} is not in the log.`); };

/** The log can't be written (a full disk, for example). Nothing was added, so nothing may be done on the strength of it. */
export class LogUnavailable extends Error {
  constructor(cause) { super(`The event log can't be written: ${cause.message}`, { cause }); this.name = "LogUnavailable"; this.code = "LOG_UNAVAILABLE"; }
}

export function openLog(file = ":memory:", { nowMs = Date.now, run = () => 1 } = {}) {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 4000; PRAGMA recursive_triggers = ON;");
  db.exec(SCHEMA);
  const cache = new Map(), listeners = new Set();
  const st = (sql) => { let s = cache.get(sql); if (!s) cache.set(sql, (s = db.prepare(sql))); return s; };
  const parse = (row) => row && JSON.parse(row.body);
  const last = () => parse(st("SELECT body FROM events ORDER BY seq DESC LIMIT 1").get());
  const byId = (id) => parse(st("SELECT body FROM events WHERE id = ?").get(id));
  const byKey = (source, key) => parse(st("SELECT body FROM events WHERE run = ? AND source = ? AND key = ?").get(run(), source, key));
  let writeError = null, waiting = null; // waiting: events of an open transaction, told to listeners once it is stored

  const tell = (events) => { for (const e of events) for (const f of listeners) queueMicrotask(() => f(e)); };
  /** Everything `work` reads and appends happens as one step: all of it is stored, or nothing. Synchronous only. */
  function transaction(work, onDisk = true) {
    if (waiting) return work();
    db.exec(`PRAGMA synchronous = ${onDisk ? "FULL" : "NORMAL"}`); // before it begins: SQLite can't change it afterwards
    try { db.exec("BEGIN IMMEDIATE"); } catch (e) { throw failed(e); }
    waiting = [];
    let result;
    try {
      result = work();
      if (typeof result?.then === "function") throw new TypeError("A transaction can't wait for anything.");
      if (waiting.length) try { db.exec("COMMIT"); writeError = null; } catch (e) { throw failed(e); } else db.exec("COMMIT");
    } catch (e) { waiting = null; if (db.isTransaction) db.exec("ROLLBACK"); throw e; }
    const events = waiting; waiting = null; tell(events);
    return result;
  }
  function failed(e) { writeError = { at: new Date().toISOString(), message: e.message }; return new LogUnavailable(e); }

  function append(input) {
    // The same key again gives the first event, even if its time or contents would no longer pass.
    if (input && typeof input.source === "string" && typeof input.key === "string") { const had = byKey(input.source, input.key); if (had) return had; }
    const e = check(input, nowMs());
    return transaction(() => {
      const had = byKey(e.source, e.key); if (had) return had;
      const causes = e.causes.map((id) => byId(id) ?? unknownCause(id));
      const before = last(), id = newId(), first = causes[0];
      const done = {
        seq: (before?.seq ?? 0) + 1, id, ...e, run: run(), recorded_at: new Date().toISOString(),
        chain: first?.chain ?? id, chains: first ? [...new Set(causes.flatMap((c) => c.chains))] : [id], depth: first ? first.depth + 1 : 0,
        based_on_untrusted: causes.some((c) => c.trust === "untrusted" || c.based_on_untrusted || freeText(c) !== null), prev: before?.hash ?? START,
      };
      done.hash = hashOf(done);
      try {
        st("INSERT INTO events (seq, body) VALUES (?, ?)").run(done.seq, JSON.stringify(done));
        for (const c of done.chains) st("INSERT INTO stories (chain, seq) VALUES (?, ?)").run(c, done.seq);
      } catch (err) { throw failed(err); }
      waiting.push(done);
      return done;
    }, !OWN_STEPS.has(e.type));
  }

  /** `place` includes everything inside it. `latest: true` gives the newest first. */
  function read({ after = 0, before = null, type = null, place = null, chain = null, run: ofRun = null, latest = false, limit = 500 } = {}) {
    const where = ["seq > ?"], args = [after];
    if (before !== null) { where.push("seq < ?"); args.push(before); }
    const types = type === null ? [] : [type].flat();
    if (types.length) { where.push(`type IN (${types.map(() => "?").join(",")})`); args.push(...types); }
    if (chain !== null) { where.push("seq IN (SELECT seq FROM stories WHERE chain = ?)"); args.push(chain); }
    if (ofRun !== null) { where.push("run = ?"); args.push(ofRun); }
    if (place !== null) { where.push("(place = ? OR substr(place, 1, ?) = ?)"); args.push(place, place.length + 1, `${place}/`); }
    const most = Math.min(Math.max(1, Math.trunc(limit)), 5000);
    // Said outright, because SQLite would otherwise walk through every event after `after` to find a few of one type.
    const by = types.length && chain === null ? " INDEXED BY event_type" : "";
    return st(`SELECT body FROM events${by} WHERE ${where.join(" AND ")} ORDER BY seq ${latest ? "DESC" : "ASC"} LIMIT ${most}`).all(...args).map(parse);
  }

  /** Walks the whole chain. { ok, events } or { ok: false, seq, text } at the first event that doesn't fit. */
  function verify() {
    let prev = START, seq = 0;
    for (const row of db.prepare("SELECT seq, body FROM events ORDER BY seq").iterate()) {
      const e = parse(row); seq++;
      if (row.seq !== seq || e.seq !== seq) return { ok: false, seq, text: `Event ${seq} is missing or out of order.` };
      if (e.prev !== prev || e.hash !== hashOf(e)) return { ok: false, seq, text: `Event ${seq} was changed after it was written.` };
      prev = e.hash;
    }
    const written = st("SELECT seq FROM sqlite_sequence WHERE name = 'events'").get()?.seq ?? 0;
    return written === seq ? { ok: true, events: seq } : { ok: false, seq: seq + 1, text: `The log ends at event ${seq}, but ${written} were written.` };
  }
  return { append, transaction, read, last, byId, byKey, verify, st, db, writeError: () => writeError, onAppend(f) { listeners.add(f); return () => listeners.delete(f); }, close: () => { listeners.clear(); db.close(); } };
}
