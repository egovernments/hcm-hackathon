import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import {
  openStore,
  PG_POOL_MAX,
  pgPoolConfig,
  pingTeamDb,
  registerSchema,
  safeReason,
  storeError,
  storeKind,
  toPgPlaceholders,
} from './backend';
import { FAKE_TEAMDB_URL, resetBackend, useBackend } from './fakePg.test-helpers';
// Imported for their schemas: on start, every store's tables are created.
import './visits';
import '../supervisor/store';

afterEach(resetBackend);

test('TEAMDB_URL picks Postgres; without it, SQLite exactly as before', async () => {
  await useBackend('sqlite');
  assert.equal(storeKind(), 'sqlite');
  assert.equal((await openStore())?.kind, 'sqlite');
  await useBackend('postgres');
  assert.equal(storeKind(), 'postgres');
  assert.equal((await openStore())?.kind, 'postgres');
});

test('the pool is five connections or fewer, and keeps the TLS handling', () => {
  assert.ok(PG_POOL_MAX <= 5);
  const config = pgPoolConfig(`${FAKE_TEAMDB_URL}?sslmode=require`);
  assert.equal(config.max, PG_POOL_MAX);
  assert.equal(config.connectionString, FAKE_TEAMDB_URL);
  assert.deepEqual(config.ssl, { rejectUnauthorized: false });
  assert.equal(pgPoolConfig(`${FAKE_TEAMDB_URL}?sslmode=disable`).ssl, false);
});

test('placeholders are numbered for Postgres, in order', () => {
  assert.equal(toPgPlaceholders('select * from t where a = ? and b in (?,?)'), 'select * from t where a = $1 and b in ($2,$3)');
  assert.equal(toPgPlaceholders('select 1'), 'select 1');
});

test('on Postgres, both tables are created on open, once, with exact coordinates', async () => {
  const pool = (await useBackend('postgres'))!;
  await openStore();
  await openStore();
  const creates = pool.queries.filter((q) => /create table if not exists/i.test(q));
  assert.equal(creates.length, 2, 'visits and visit_evidence, each once');
  assert.ok(creates.some((q) => /create table if not exists visits\b/.test(q)));
  assert.ok(creates.some((q) => /create table if not exists visit_evidence\b/.test(q)));
  const visits = creates.find((q) => /visits \(/.test(q))!;
  assert.match(visits, /lat\s+double precision/);
  assert.doesNotMatch(visits, /\breal\b/, 'Postgres real is four bytes: about a metre off');
  assert.ok(!pool.queries.some((q) => /pragma/i.test(q)), 'no SQLite-only statement reaches Postgres');
});

test('creating the tables again on a database that has them is harmless', async () => {
  const pool = (await useBackend('postgres'))!;
  await openStore();
  // A redeploy: same database, new process.
  const again = (await import('./backend')).postgresBackend(pool);
  for (const q of pool.queries.filter((q) => /create table/i.test(q))) await again.exec(q);
  assert.equal(await storeError(), null);
});

test('a store registered after the first open still gets its table', async () => {
  const pool = (await useBackend('postgres'))!;
  await openStore();
  registerSchema({ name: 'late_test_table', sql: () => 'create table if not exists late_test_table (id text)' });
  await openStore();
  assert.ok(pool.queries.some((q) => q.includes('late_test_table')));
});

test('teamDb health: not set, ok, unreachable', async () => {
  await useBackend('sqlite');
  assert.equal(await pingTeamDb(), 'not set');
  const pool = (await useBackend('postgres'))!;
  assert.equal(await pingTeamDb(), 'ok');
  pool.down = true;
  assert.equal(await pingTeamDb(), 'unreachable');
});

test('a Postgres error is reduced to its code: no host, user or value', () => {
  const host = Object.assign(new Error('getaddrinfo ENOTFOUND teamdb'), { code: 'ENOTFOUND' });
  const user = Object.assign(new Error('password authentication failed for user "someone"'), { code: '28P01' });
  assert.equal(safeReason(host), 'ENOTFOUND');
  assert.equal(safeReason(user), '28P01');
  assert.equal(safeReason(new Error('The server does not support SSL connections')), 'server has no TLS; add sslmode=disable');
  assert.equal(safeReason(new Error('duplicate key value (visit_id)=(x)')), 'no error code');
  assert.equal(safeReason('teamdb'), 'no error code');
});
