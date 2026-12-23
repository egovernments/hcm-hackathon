/**
 * What health reports when values are unset (nothing here opens a
 * connection), then `teamDb` on SQLite and on a fake team database pool.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, test } from 'node:test';

import type { Request, Response } from 'express';

import { resetBackend, useBackend } from './db/fakePg.test-helpers';
import { healthHandler, probeDatabase, probeHcm } from './health';

for (const key of ['HCM_URL', 'HCM_USERNAME', 'HCM_PASSWORD', 'DATABASE_URL', 'TEAMDB_URL', 'DASTAK_HCM_CLIENT', 'TEAM', 'TENANT']) {
  delete process.env[key];
}
process.env.DASTAK_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dastak-')), 'v.db');

test('no HCM_URL or DATABASE_URL reports "not set" and says which', async () => {
  assert.deepEqual(await probeHcm(undefined), { status: 'not set', detail: 'HCM_URL is not set' });
  assert.deepEqual(await probeDatabase(''), { status: 'not set', detail: 'DATABASE_URL is not set' });
});

test('a URL without credentials is "not set", naming the variables and no value', async () => {
  assert.deepEqual(await probeHcm('https://hcm.invalid'), {
    status: 'not set',
    detail: 'fixture: HCM_URL, HCM_USERNAME, HCM_PASSWORD not set',
  });
});

test('with nothing set the endpoint still answers 200, with statuses only', async () => {
  let status = 0;
  let body: Record<string, unknown> = {};
  const res = {
    status(code: number) {
      status = code;
      return res;
    },
    json(json: Record<string, unknown>) {
      body = json;
      return res;
    },
  };
  await healthHandler({} as Request, res as unknown as Response);
  assert.equal(status, 200);
  const { time, ...rest } = body;
  assert.ok(!Number.isNaN(Date.parse(String(time))));
  assert.deepEqual(rest, {
    service: 'dastak',
    status: 'ok',
    team: null,
    tenant: 'kb',
    dependencies: {
      hcm: { status: 'not set' },
      database: { status: 'not set' },
      teamDb: { status: 'not set' },
      dastakRecord: { status: 'ok' },
    },
  });
});

// ---------------------------------------------------------------------------
// teamDb, on each backend
// ---------------------------------------------------------------------------

interface Health {
  dependencies: Record<string, { status: string }>;
}

async function health(): Promise<{ status: number; body: Health; raw: string }> {
  let status = 0;
  let body: unknown;
  const res = {
    status(code: number) {
      status = code;
      return res;
    },
    json(value: unknown) {
      body = value;
      return res;
    },
  } as unknown as Response;
  await healthHandler({} as Request, res);
  return { status, body: body as Health, raw: JSON.stringify(body) };
}

describe('teamDb', () => {
  afterEach(resetBackend);

  test('is "not set" on a laptop, and the record is the SQLite file', async () => {
    await useBackend('sqlite');
    const { status, body } = await health();
    assert.equal(status, 200);
    assert.equal(body.dependencies.teamDb?.status, 'not set');
    assert.equal(body.dependencies.dastakRecord?.status, 'ok');
  });

  test('is "ok" when the team database answers, with no host or user in the answer', async () => {
    await useBackend('postgres');
    const { body, raw } = await health();
    assert.equal(body.dependencies.teamDb?.status, 'ok');
    assert.equal(body.dependencies.dastakRecord?.status, 'ok');
    assert.ok(!raw.includes('teamdb.invalid') && !raw.includes('postgres://'), raw);
  });

  test('is "unreachable" when it does not answer, and health still answers 200', async () => {
    const pool = await useBackend('postgres');
    pool!.down = true;
    const { status, body, raw } = await health();
    assert.equal(status, 200);
    assert.equal(body.dependencies.teamDb?.status, 'unreachable');
    assert.equal(body.dependencies.dastakRecord?.status, 'unreachable');
    assert.ok(!raw.includes('ECONNREFUSED') && !raw.includes('10.0.0.1'), raw);
  });
});
