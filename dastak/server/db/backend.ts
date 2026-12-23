/**
 * Where Dastak's own record lives: SQLite in the container, or the team's
 * permanent Postgres.
 *
 * - **`TEAMDB_URL` set** (deployed): Postgres, through a `pg` pool of at most
 *   five connections. The database is reachable only from deployed services,
 *   and it survives a redeploy.
 * - **`TEAMDB_URL` unset** (laptop, tests): the SQLite file, exactly as before
 *   (`DASTAK_DB_PATH`, default in the temp directory). Lost on redeploy.
 *
 * `DATABASE_URL` is a different database: the read-only HCM copy. Nothing here
 * reads it.
 *
 * Both backends take the same SQL, written with `?` placeholders; the Postgres
 * backend numbers them (`$1`, `$2`, …). Keep `?` out of string literals.
 *
 * Every store registers its tables with `registerSchema`. `openStore` creates
 * them all (`create table if not exists`), once per backend, so it is safe to
 * call on every request and on start.
 *
 * A store that cannot be opened is reported and swallowed, never thrown:
 * losing Dastak's own record is bad, and refusing to file a visit to HCM
 * because of it is worse.
 */

import fs from 'node:fs';
import path from 'node:path';

import { pgConfigFor } from './pgConfig';

export type BackendKind = 'sqlite' | 'postgres';

export interface StoreBackend {
  readonly kind: BackendKind;
  /** One or more statements with no parameters, for schema. */
  exec(sql: string): Promise<void>;
  run(sql: string, params?: unknown[]): Promise<void>;
  get<T>(sql: string, params?: unknown[]): Promise<T | undefined>;
  all<T>(sql: string, params?: unknown[]): Promise<T[]>;
  close(): Promise<void>;
}

// ---------------------------------------------------------------------------
// SQLite
// ---------------------------------------------------------------------------

interface SqliteLike {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...params: unknown[]): unknown;
    get(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
  };
  close(): void;
}

/**
 * The SQLite file.
 *
 * It must sit somewhere writable. The container runs as the unprivileged
 * `node` user with the app tree copied read-ish, so the default is `/tmp`
 * rather than the app directory — a store that cannot be opened at boot is a
 * worse failure than one that is wiped on redeploy, because it is silent.
 */
export function sqlitePath(): string {
  return process.env.DASTAK_DB_PATH ?? path.join(process.env.TMPDIR ?? '/tmp', 'dastak-visits.sqlite');
}

/**
 * `node:sqlite` ships with Node and needs no native build. It is required
 * lazily: on a runtime without it this must degrade, not crash at import.
 */
export function sqliteBackend(file = sqlitePath()): StoreBackend {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { DatabaseSync } = require('node:sqlite') as {
    DatabaseSync: new (path: string) => SqliteLike;
  };
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  return {
    kind: 'sqlite',
    exec: async (sql) => db.exec(sql),
    run: async (sql, params = []) => {
      db.prepare(sql).run(...params);
    },
    get: async <T>(sql: string, params: unknown[] = []) => db.prepare(sql).get(...params) as T | undefined,
    all: async <T>(sql: string, params: unknown[] = []) => db.prepare(sql).all(...params) as T[],
    close: async () => db.close(),
  };
}

// ---------------------------------------------------------------------------
// Postgres
// ---------------------------------------------------------------------------

/** The slice of `pg.Pool` the backend uses, so a test can stand in for it. */
export interface PgPoolLike {
  query(text: string, params?: unknown[]): Promise<{ rows: unknown[] }>;
  end(): Promise<void>;
  on?(event: 'error', listener: (err: Error) => void): unknown;
}

/** Never more than five: the team database is shared by every Dastak replica. */
export const PG_POOL_MAX = 5;

export function pgPoolConfig(url: string) {
  return {
    ...pgConfigFor(url),
    max: PG_POOL_MAX,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30_000,
  };
}

function defaultPoolFactory(url: string): PgPoolLike {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Pool } = require('pg') as typeof import('pg');
  return new Pool(pgPoolConfig(url));
}

let poolFactory: (url: string) => PgPoolLike = defaultPoolFactory;

/** Test seam: the next Postgres backend opened uses this pool. */
export function setPgPoolFactory(factory: ((url: string) => PgPoolLike) | null): void {
  poolFactory = factory ?? defaultPoolFactory;
}

/** `?` → `$1`, `$2`, … in order. */
export function toPgPlaceholders(sql: string): string {
  let n = 0;
  return sql.replace(/\?/g, () => `$${++n}`);
}

export function postgresBackend(pool: PgPoolLike): StoreBackend {
  // An idle client that drops (a database restart, a network blip) emits
  // 'error' on the pool; unhandled, that would take the whole process down.
  pool.on?.('error', (err) => console.error(`team db: idle connection lost (${safeReason(err)})`));
  const query = async (sql: string, params: unknown[] = []) =>
    (await pool.query(toPgPlaceholders(sql), params)).rows;
  return {
    kind: 'postgres',
    exec: async (sql) => {
      await pool.query(sql);
    },
    run: async (sql, params) => {
      await query(sql, params);
    },
    get: async <T>(sql: string, params?: unknown[]) => (await query(sql, params))[0] as T | undefined,
    all: async <T>(sql: string, params?: unknown[]) => (await query(sql, params)) as T[],
    close: () => pool.end(),
  };
}

/**
 * Why a Postgres call failed, without a host, user, database name or value.
 *
 * pg's messages name the host ("getaddrinfo ENOTFOUND …") and the user
 * ("password authentication failed for user …"), so only the code is kept,
 * plus the one message that has none and matters most here.
 */
export function safeReason(err: unknown): string {
  if (err && typeof err === 'object') {
    const code = (err as { code?: unknown }).code;
    if (typeof code === 'string' && /^[A-Z0-9_]+$/.test(code)) return code;
    const message = (err as { message?: unknown }).message;
    if (typeof message === 'string') {
      if (/does not support SSL/i.test(message)) return 'server has no TLS; add sslmode=disable';
      if (/timeout/i.test(message)) return 'timed out';
    }
  }
  return 'no error code';
}

// ---------------------------------------------------------------------------
// Opening, once
// ---------------------------------------------------------------------------

export interface Schema {
  name: string;
  /** `create table if not exists …`, for the given dialect. */
  sql(kind: BackendKind): string;
  /** Brings an older table up to date. Must be idempotent. */
  migrate?(backend: StoreBackend): Promise<void>;
}

const schemas = new Map<string, Schema>();

/** Called by each store at import. Creation happens at the next `openStore`. */
export function registerSchema(schema: Schema): void {
  schemas.set(schema.name, schema);
}

/** The backend `TEAMDB_URL` asks for. */
export function storeKind(): BackendKind {
  return process.env.TEAMDB_URL ? 'postgres' : 'sqlite';
}

/** After a failed open, Postgres is tried again no sooner than this. */
const RETRY_MS = 15_000;

let backend: StoreBackend | null = null;
let applied = new Set<string>();
let opening: Promise<StoreBackend | null> | null = null;
let openError: string | null = null;
let failedAt = 0;

/**
 * The store with every registered table created, or null when it cannot be
 * opened. Never throws.
 *
 * A SQLite failure is final for the process (the file will not appear). A
 * Postgres failure is retried after `RETRY_MS`: the database is across a
 * network, and a deploy can start before it answers.
 */
export async function openStore(): Promise<StoreBackend | null> {
  if (backend && [...schemas.keys()].every((name) => applied.has(name))) return backend;
  if (opening) return opening;
  if (openError && (storeKind() === 'sqlite' || Date.now() - failedAt < RETRY_MS)) return null;

  opening = (async () => {
    try {
      if (!backend) {
        backend = process.env.TEAMDB_URL
          ? postgresBackend(poolFactory(process.env.TEAMDB_URL))
          : sqliteBackend();
      }
      for (const schema of schemas.values()) {
        if (applied.has(schema.name)) continue;
        await backend.exec(schema.sql(backend.kind));
        await schema.migrate?.(backend);
        applied.add(schema.name);
      }
      openError = null;
      return backend;
    } catch (err) {
      failedAt = Date.now();
      if (backend?.kind === 'postgres') {
        openError = safeReason(err);
        console.error(`team db unavailable (${openError}); visits are filed to HCM anyway`);
      } else {
        openError = err instanceof Error ? err.message : String(err);
        console.error(`dastak visit store unavailable (${openError}); visits are filed to HCM anyway`);
        // A half-opened SQLite file stays open for the process; nothing to retry.
      }
      return null;
    } finally {
      opening = null;
    }
  })();
  return opening;
}

/** Why the store is unavailable, or null when it is fine. Opens it if nothing has yet. */
export async function storeError(): Promise<string | null> {
  await openStore();
  return openError;
}

/**
 * Whether the team database answers `select 1`, for `/api/health`.
 * `not set` without `TEAMDB_URL`; never a host, user or message.
 */
export async function pingTeamDb(timeoutMs = 2500): Promise<'ok' | 'unreachable' | 'not set'> {
  if (!process.env.TEAMDB_URL) return 'not set';
  try {
    if (!backend) await openStore();
    if (!backend || backend.kind !== 'postgres') return 'unreachable';
    const live = backend;
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      live.get('select 1 as ok'),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
      }),
    ]).finally(() => clearTimeout(timer));
    return 'ok';
  } catch {
    return 'unreachable';
  }
}

/** Test seam, and shutdown: drops the backend so the next open starts fresh. */
export async function closeStore(): Promise<void> {
  const closing = backend;
  backend = null;
  applied = new Set();
  opening = null;
  openError = null;
  failedAt = 0;
  await closing?.close().catch(() => undefined);
}
