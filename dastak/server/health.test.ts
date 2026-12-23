/** Only what health reports when values are unset: nothing here opens a connection. */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import type { Request, Response } from 'express';

import { healthHandler, probeDatabase, probeHcm } from './health';

for (const key of ['HCM_URL', 'HCM_USERNAME', 'HCM_PASSWORD', 'DATABASE_URL', 'DASTAK_HCM_CLIENT', 'TEAM', 'TENANT']) {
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
      dastakRecord: { status: 'ok' },
    },
  });
});
