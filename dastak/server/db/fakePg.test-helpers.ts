/**
 * An in-process stand-in for a `pg.Pool`, for tests. The live team database
 * is reachable only from deployed services, and `pg-mem` is not a dependency.
 *
 * It speaks the wire-level shape the Postgres backend relies on — `$1`
 * placeholders, `{ rows }` results, several statements in one parameterless
 * query — and stores into an in-memory SQLite. It refuses `?` placeholders and
 * SQLite-only statements, so SQL that would only work on SQLite fails here
 * too. It is not Postgres: a Postgres-only type or syntax error is not caught.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { closeStore, setPgPoolFactory, type BackendKind, type PgPoolLike } from './backend';

interface Sqlite {
  exec(sql: string): void;
  prepare(sql: string): { run(...p: unknown[]): unknown; all(...p: unknown[]): unknown[] };
  close(): void;
}

export interface FakePgPool extends PgPoolLike {
  /** Every statement received, as sent. */
  readonly queries: string[];
  /** While true, every query fails as an unreachable server would. */
  down: boolean;
  ended: boolean;
}

export function fakePgPool(): FakePgPool {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path: string) => Sqlite };
  const db = new DatabaseSync(':memory:');

  const pool: FakePgPool = {
    queries: [],
    down: false,
    ended: false,
    async query(text: string, params: unknown[] = []) {
      if (pool.ended) throw new Error('Cannot use a pool after calling end on the pool');
      if (pool.down) throw Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:5432'), { code: 'ECONNREFUSED' });
      pool.queries.push(text);
      if (text.includes('?')) throw Object.assign(new Error('syntax error at or near "?"'), { code: '42601' });
      if (/^\s*pragma\b/i.test(text)) throw Object.assign(new Error('syntax error at or near "pragma"'), { code: '42601' });
      const highest = Math.max(0, ...[...text.matchAll(/\$(\d+)/g)].map((m) => Number(m[1])));
      if (highest !== params.length) {
        throw Object.assign(new Error(`bind message supplies ${params.length} parameters`), { code: '08P01' });
      }

      const sql = text.replace(/\$(\d+)/g, '?$1');
      if (params.length === 0 && !/^\s*select\b/i.test(sql)) {
        db.exec(sql);
        return { rows: [] };
      }
      const statement = db.prepare(sql);
      if (/^\s*select\b/i.test(sql)) return { rows: statement.all(...params) };
      statement.run(...params);
      return { rows: [] };
    },
    async end() {
      pool.ended = true;
      db.close();
    },
    on() {
      return pool;
    },
  };
  return pool;
}

// ---------------------------------------------------------------------------
// Running one suite against both backends
// ---------------------------------------------------------------------------

/** Not a real host: `.invalid` never resolves. No user, no password. */
export const FAKE_TEAMDB_URL = 'postgres://teamdb.invalid:5432/dastak';

export const BACKENDS = ['sqlite', 'postgres'] as const;

/**
 * Point the stores at a fresh backend: a new SQLite file in a temp directory,
 * or a new fake pool behind `TEAMDB_URL`. Returns the pool for Postgres.
 */
export async function useBackend(kind: BackendKind): Promise<FakePgPool | null> {
  await closeStore();
  if (kind === 'postgres') {
    const pool = fakePgPool();
    setPgPoolFactory(() => pool);
    process.env.TEAMDB_URL = FAKE_TEAMDB_URL;
    delete process.env.DASTAK_DB_PATH;
    return pool;
  }
  setPgPoolFactory(null);
  delete process.env.TEAMDB_URL;
  process.env.DASTAK_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dastak-store-')), 'v.db');
  return null;
}

/** Back to the default: no backend open, no `TEAMDB_URL`, the real pool factory. */
export async function resetBackend(): Promise<void> {
  await closeStore();
  setPgPoolFactory(null);
  delete process.env.TEAMDB_URL;
  delete process.env.DASTAK_DB_PATH;
}
