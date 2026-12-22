import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Request, Response } from 'express';

import type { HcmClient, NearbyHousehold } from '../hcm';
import { loadBrainConfig } from '../brain/config';
import { checkDuplicate, duplicateLines } from './index';
import { duplicateCheckHandler } from './route';

/** A client that answers the household search only, the way the test needs. */
function client(search: () => Promise<NearbyHousehold[]>): HcmClient {
  return { searchHouseholdsNear: search } as unknown as HcmClient;
}

const DOOR = { lat: 12.9716, lng: 77.5946, accuracyM: 5 };

test('every duplicate line is the SOP file wording', () => {
  const lines = loadBrainConfig().lines.duplicate;
  assert.deepEqual(duplicateLines(), {
    match: lines.match.spoken,
    clear: lines.clear.spoken,
    couldNotCheck: lines.couldNotCheck.spoken,
    noLocation: lines.noLocation.spoken,
  });
  for (const line of Object.values(duplicateLines())) assert.ok(line.trim());
});

test('no household nearby: the clear line', async () => {
  const answer = await checkDuplicate(DOOR, { client: client(async () => []) });
  assert.deepEqual(answer, { status: 'clear', spoken: duplicateLines().clear });
});

test('a search that fails: the could-not-check line, still clear', async () => {
  const failing = client(async () => {
    throw new Error('offline');
  });
  const answer = await checkDuplicate(DOOR, { client: failing });
  assert.deepEqual(answer, { status: 'clear', spoken: duplicateLines().couldNotCheck });
});

test('no location in the request: 200 and the no-location line', async () => {
  let status = 0;
  let body: unknown;
  const res = {
    status(code: number) {
      status = code;
      return this;
    },
    json(value: unknown) {
      body = value;
      return this;
    },
  } as unknown as Response;
  await duplicateCheckHandler({ body: {} } as Request, res);
  assert.equal(status, 200);
  assert.deepEqual(body, { status: 'clear', spoken: duplicateLines().noLocation });
});
