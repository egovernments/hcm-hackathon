import { AsyncLocalStorage } from "node:async_hooks";
import { DatabaseSync } from "node:sqlite";
import { randomBytes } from "node:crypto";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('report','template')), owner TEXT NOT NULL,
  title TEXT NOT NULL, audience TEXT NOT NULL, version INTEGER NOT NULL, status TEXT, official_version INTEGER, official_area TEXT,
  requires_approval INTEGER, from_template TEXT, meta TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS versions (
  item_id TEXT NOT NULL REFERENCES items(id), version INTEGER NOT NULL, spec TEXT NOT NULL, blanks TEXT,
  by TEXT NOT NULL, at TEXT NOT NULL, note TEXT, PRIMARY KEY (item_id, version));
CREATE TABLE IF NOT EXISTS shares (
  id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES items(id), channel TEXT NOT NULL, who_kind TEXT, who TEXT, right TEXT,
  by TEXT NOT NULL, at TEXT NOT NULL, note TEXT, run_id TEXT, dedupe TEXT);
CREATE UNIQUE INDEX IF NOT EXISTS one_grant ON shares (item_id, who_kind, who) WHERE channel = 'app';
CREATE TABLE IF NOT EXISTS revoked (item_id TEXT NOT NULL, who_kind TEXT NOT NULL, who TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (item_id, who_kind, who));
CREATE TABLE IF NOT EXISTS metrics (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, meaning TEXT NOT NULL, formula TEXT NOT NULL, uses TEXT NOT NULL, campaign TEXT,
  by TEXT NOT NULL, at TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'proposed', history TEXT NOT NULL DEFAULT '[]');
CREATE TABLE IF NOT EXISTS campaigns (id TEXT PRIMARY KEY, label TEXT NOT NULL, type TEXT, timezone TEXT NOT NULL, cycles TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS schedules (
  id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES items(id), owner TEXT NOT NULL, name TEXT NOT NULL, rule TEXT NOT NULL,
  timezone TEXT NOT NULL, campaign TEXT, channel TEXT NOT NULL, recipients TEXT NOT NULL, format TEXT, active INTEGER NOT NULL DEFAULT 1,
  next_run_at TEXT, state TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS due ON schedules (active, next_run_at);
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY, schedule_id TEXT, item_id TEXT NOT NULL, slot TEXT NOT NULL, by TEXT NOT NULL, trigger TEXT NOT NULL,
  status TEXT NOT NULL, reason TEXT, attempts INTEGER NOT NULL DEFAULT 0, retry_at TEXT, plan TEXT NOT NULL,
  started_at TEXT NOT NULL, finished_at TEXT);
CREATE UNIQUE INDEX IF NOT EXISTS one_run_per_slot ON runs (schedule_id, slot) WHERE schedule_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY, run_id TEXT, item_id TEXT, to_key TEXT NOT NULL, to_role TEXT, address TEXT, channel TEXT NOT NULL,
  status TEXT NOT NULL, simulated INTEGER NOT NULL, subject TEXT, text TEXT, html TEXT, detail TEXT NOT NULL DEFAULT '{}', at TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS one_message_per_run ON messages (run_id, channel, to_key) WHERE run_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS inbox ON messages (to_key, at);
-- Names to show for people who signed in, and where to send word when a schedule stops. Never used to decide access.
CREATE TABLE IF NOT EXISTS people (id TEXT PRIMARY KEY, tenant TEXT NOT NULL, label TEXT NOT NULL, role TEXT, area TEXT);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, person TEXT NOT NULL, role TEXT NOT NULL, area TEXT, action TEXT NOT NULL,
  outcome TEXT NOT NULL, item_id TEXT, item_title TEXT, item_owner TEXT, detail TEXT NOT NULL DEFAULT '{}');
-- Which emails their reader has opened (mailbox.mjs). The emails themselves stay on the mail server.
CREATE TABLE IF NOT EXISTS mail_read (message_id TEXT PRIMARY KEY, at TEXT NOT NULL);
-- Reports set up by somebody who sees no figures (setup.mjs). Their runs have no place for a figure, a reason or a duration.
CREATE TABLE IF NOT EXISTS setups (
  id TEXT PRIMARY KEY, tenant TEXT NOT NULL, owner TEXT NOT NULL, report TEXT NOT NULL, rule TEXT NOT NULL, timezone TEXT NOT NULL, campaign TEXT NOT NULL,
  roles TEXT NOT NULL, formats TEXT NOT NULL, active INTEGER NOT NULL, next_run_at TEXT, created_at TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS setup_runs (
  id TEXT PRIMARY KEY, setup_id TEXT NOT NULL, slot TEXT NOT NULL, plan TEXT NOT NULL, open INTEGER NOT NULL, outcome TEXT, attempts INTEGER NOT NULL DEFAULT 0,
  retry_at TEXT, UNIQUE (setup_id, slot));
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT, 'the audit trail is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT, 'the audit trail is append-only'); END;
`;

/** The program behind the present request, for the audit trail. Nothing outside a request: a schedule runs by itself. */
export const asking = new AsyncLocalStorage();
export function appOf(headers) {
  const clean = (v) => String(v ?? "").slice(0, 40).replace(/[^\w.:-]/g, "");
  return clean(headers["x-app"]) || `no name, ${clean(String(headers["user-agent"] ?? "").split(/[\s/]/)[0]) || "unknown"}`;
}
export const newId = (prefix) => `${prefix}_${randomBytes(6).toString("base64url").replace(/[-_]/g, "x").toLowerCase()}`;

export function openDb(path) {
  const raw = new DatabaseSync(path);
  raw.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 4000; PRAGMA foreign_keys = ON; PRAGMA recursive_triggers = ON;");
  raw.exec(SCHEMA);
  // The main figures as they were when it was sent, so a reader can see what changed since.
  for (const t of ["messages", "runs", "shares"]) if (!raw.prepare(`PRAGMA table_info(${t})`).all().some((c) => c.name === "figures")) raw.exec(`ALTER TABLE ${t} ADD COLUMN figures TEXT`);
  // Which version was sent. For what went out before this was kept: the version that was the present one at that moment.
  if (!raw.prepare("PRAGMA table_info(messages)").all().some((c) => c.name === "version")) {
    raw.exec("ALTER TABLE messages ADD COLUMN version INTEGER");
    raw.exec("UPDATE messages SET version = (SELECT max(version) FROM versions v WHERE v.item_id = messages.item_id AND v.at <= messages.at) WHERE item_id IN (SELECT id FROM items WHERE kind = 'report')");
  }
  raw.exec("CREATE INDEX IF NOT EXISTS sent_versions ON messages (item_id, to_key, at)");
  // Everything belongs to one tenant. What was there before sign-in existed belongs to the simulation.
  for (const t of ["items", "metrics", "audit"]) if (!raw.prepare(`PRAGMA table_info(${t})`).all().some((c) => c.name === "tenant")) raw.exec(`ALTER TABLE ${t} ADD COLUMN tenant TEXT NOT NULL DEFAULT 'demo'`);
  // Entries written by another program of ours say so, and each of their ids counts once.
  if (!raw.prepare("PRAGMA table_info(audit)").all().some((c) => c.name === "source")) raw.exec("ALTER TABLE audit ADD COLUMN source TEXT");
  // Which program asked. It is what the program says of itself, so it answers "where did this come from" and never decides a right.
  if (!raw.prepare("PRAGMA table_info(audit)").all().some((c) => c.name === "app")) raw.exec("ALTER TABLE audit ADD COLUMN app TEXT");
  raw.exec("CREATE TABLE IF NOT EXISTS outside_entries (source TEXT NOT NULL, id TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (source, id))");
  const cache = new Map();
  const st = (sql) => { let s = cache.get(sql); if (!s) cache.set(sql, (s = raw.prepare(sql))); return s; };
  let depth = 0;
  return {
    raw,
    all: (sql, ...a) => st(sql).all(...a),
    get: (sql, ...a) => st(sql).get(...a),
    run: (sql, ...a) => st(sql).run(...a),
    insert(table, row) {
      const k = Object.keys(row);
      return st(`INSERT INTO ${table} (${k.join(",")}) VALUES (${k.map(() => "?").join(",")})`).run(...Object.values(row));
    },
    tx(fn) { // synchronous only
      if (depth) return fn();
      raw.exec("BEGIN IMMEDIATE"); depth++;
      try { const r = fn(); raw.exec("COMMIT"); return r; } catch (e) { raw.exec("ROLLBACK"); throw e; } finally { depth--; }
    },
    close: () => raw.close(),
  };
}
export const isDuplicate = (e) => /UNIQUE constraint failed/.test(e?.message ?? "");
