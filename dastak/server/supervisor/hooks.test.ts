/** Confirm and skip, through the real visit routes, leave evidence behind. */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import type { VisitResult } from '../../contracts';
import { closeVisitStore, getVisit } from '../db/visits';
import { resetHcmClient } from '../hcm';
import { createApp } from '../index';
import { getEvidence } from './store';

const result: VisitResult = {
  household: { headName: 'Test Head', memberCount: 2, landmark: '', boundaryCode: '', lat: 12.9364, lng: 77.6191 },
  individuals: [
    { name: 'Test Head', isHead: true, age: 30 },
    { name: 'Child A', isHead: false, age: 2 },
  ],
  scenario: { id: 'normal_delivery', confidence: 1 },
  sop: [],
  delivery: [{ individualIndex: 1, product: 'SPAQ 2', status: 'delivered' }],
  eligibility: [{ individualIndex: 1, sick: false, fever: false, spaqRecently: false }],
  gaps: [],
  hcmOutcome: 'delivered',
  allClear: true,
  summarySpoken: '',
};

async function until<T>(read: () => Promise<T | null>): Promise<T> {
  for (let i = 0; i < 50; i++) {
    const value = await read();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('evidence never arrived');
}

test('confirm and skip save evidence through the visit routes', async (t) => {
  await closeVisitStore();
  process.env.DASTAK_HCM_CLIENT = 'fixture';
  process.env.DASTAK_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dastak-hook-')), 'v.db');
  resetHcmClient();
  t.after(async () => {
    await closeVisitStore();
    delete process.env.DASTAK_DB_PATH;
  });

  const server = createApp().listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  const post = (url: string, body: unknown) =>
    fetch(`http://127.0.0.1:${port}${url}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  const confirmed = await post('/api/visit/confirm', {
    capture: {
      visitId: 'hook-visit-1',
      workerId: 'w-1',
      transcript: 'x',
      startedAt: '2026-12-23T05:00:00.000Z',
      endedAt: '2026-12-23T05:01:00.000Z',
      gps: { lat: 12.9364, lng: 77.6191, accuracyM: 45 },
    },
    result,
  });
  assert.equal(confirmed.status, 200);
  const visit = await until(() => getEvidence('hook-visit-1'));
  assert.equal(visit.stage, 'confirmed');
  assert.equal(visit.minutes, 1);
  assert.equal(visit.accuracyM, 45);
  assert.equal(visit.children[0]?.packSeen, false);
  assert.match(visit.hcmHouseholdId ?? '', /\S/, 'the household id HCM gave is kept');

  const skipped = await post('/api/visit/skip', {
    visitId: 'hook-skip-1',
    workerId: 'w-2',
    lat: 12.9365,
    lng: 77.6192,
    reason: 'closed',
    spokenReason: '',
  });
  assert.equal(skipped.status, 200);
  const skip = await until(() => getEvidence('hook-skip-1'));
  assert.equal(skip.stage, 'skipped');
  assert.equal(skip.skipReasonGiven, false);
  assert.equal(skip.workerId, 'w-2', 'a skip keeps who skipped it');
  assert.equal((await getVisit('hook-skip-1'))?.workerId, 'w-2', "and so does Dastak's own record");
  assert.match(skip.hcmHouseholdId ?? '', /\S/);
});
