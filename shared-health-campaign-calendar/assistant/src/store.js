// This part's own small store. It never reads or writes the HCM database.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const TABLES = `
CREATE TABLE IF NOT EXISTS campaign (
  id TEXT PRIMARY KEY, source TEXT NOT NULL, external_id TEXT NOT NULL, project_id TEXT,
  name TEXT NOT NULL, type TEXT NOT NULL, organisation TEXT, country TEXT,
  start_day TEXT NOT NULL, end_day TEXT NOT NULL, target_group TEXT, rounds TEXT,
  active INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS area (
  campaign_id TEXT NOT NULL REFERENCES campaign(id) ON DELETE CASCADE,
  place_key TEXT NOT NULL, code TEXT, district TEXT NOT NULL, region TEXT, country TEXT,
  start_day TEXT NOT NULL, end_day TEXT NOT NULL,
  PRIMARY KEY (campaign_id, place_key)
);
CREATE INDEX IF NOT EXISTS area_place ON area(place_key);
CREATE TABLE IF NOT EXISTS question (
  id TEXT PRIMARY KEY, talk TEXT NOT NULL, at TEXT NOT NULL, mode TEXT NOT NULL, words TEXT NOT NULL,
  outcome TEXT NOT NULL, topic TEXT, place TEXT, looked TEXT, ms INTEGER, first_ms INTEGER,
  version TEXT, model TEXT, tokens_in INTEGER, tokens_out INTEGER, cost REAL, useful INTEGER, reason TEXT
);
CREATE INDEX IF NOT EXISTS question_at ON question(at);
CREATE TABLE IF NOT EXISTS change (
  id INTEGER PRIMARY KEY AUTOINCREMENT, campaign_id TEXT NOT NULL, what TEXT NOT NULL,
  old_value TEXT, new_value TEXT, cause TEXT NOT NULL, at TEXT NOT NULL
);
-- What the calendar itself says about two campaigns that meet: clash or combine.
CREATE TABLE IF NOT EXISTS verdict (pair TEXT PRIMARY KEY, says TEXT NOT NULL);
-- Pairs that still overlap, but the calendar says a decision was made.
CREATE TABLE IF NOT EXISTS decided (pair TEXT PRIMARY KEY);
-- Every overlap the calendar flags, as it gave it: score, reason, state and what happened to it.
CREATE TABLE IF NOT EXISTS flag (id TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sync_state (id INTEGER PRIMARY KEY CHECK (id = 1), last_ok TEXT, last_try TEXT, problem TEXT, summary TEXT);
`;

export function openStore(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  db.exec(TABLES);

  const statements = new Map();
  const sql = (query) => {
    if (!statements.has(query)) statements.set(query, db.prepare(query));
    return statements.get(query);
  };
  let depth = 0;
  return {
    get: (query, ...args) => sql(query).get(...args),
    all: (query, ...args) => sql(query).all(...args),
    run: (query, ...args) => sql(query).run(...args),
    transaction(work) {
      if (depth) return work();
      db.exec('BEGIN IMMEDIATE');
      depth = 1;
      try {
        const result = work();
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      } finally {
        depth = 0;
      }
    },
    close: () => db.close(),
  };
}
