import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import type { Request, Response } from 'express';

import { resetBackend, useBackend } from './db/fakePg.test-helpers';
import { healthHandler } from './health';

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

afterEach(resetBackend);

test('teamDb is "not set" on a laptop, and the record is the SQLite file', async () => {
  await useBackend('sqlite');
  const { status, body } = await health();
  assert.equal(status, 200);
  assert.equal(body.dependencies.teamDb?.status, 'not set');
  assert.equal(body.dependencies.dastakRecord?.status, 'ok');
});

test('teamDb is "ok" when the team database answers, with no host or user in the answer', async () => {
  await useBackend('postgres');
  const { body, raw } = await health();
  assert.equal(body.dependencies.teamDb?.status, 'ok');
  assert.equal(body.dependencies.dastakRecord?.status, 'ok');
  assert.ok(!raw.includes('teamdb.invalid') && !raw.includes('postgres://'), raw);
});

test('teamDb is "unreachable" when it does not answer, and health still answers 200', async () => {
  const pool = await useBackend('postgres');
  pool!.down = true;
  const { status, body, raw } = await health();
  assert.equal(status, 200);
  assert.equal(body.dependencies.teamDb?.status, 'unreachable');
  assert.equal(body.dependencies.dastakRecord?.status, 'unreachable');
  assert.ok(!raw.includes('ECONNREFUSED') && !raw.includes('10.0.0.1'), raw);
});
