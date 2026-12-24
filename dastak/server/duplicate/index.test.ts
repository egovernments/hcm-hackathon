import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Request, Response } from 'express';

import type { HcmClient, NearbyHousehold } from '../hcm';
import { loadBrainConfig } from '../brain/config';
import { loadTenantConfig } from '../../config';
import type { RecordedDoor } from '../db/visits';
import { checkDuplicate, duplicateLines, effectiveRadiusM } from './index';
import { duplicateCheckHandler } from './route';

/** A client that answers the household search only, the way the test needs. */
function client(search: () => Promise<NearbyHousehold[]>): HcmClient {
  return { searchHouseholdsNear: search } as unknown as HcmClient;
}

const DOOR = { lat: 12.9716, lng: 77.5946, accuracyM: 5 };

/** Dastak's own record, empty: keeps a test off the shared visit store. */
const none = async (): Promise<RecordedDoor[]> => [];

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
  const answer = await checkDuplicate(DOOR, { client: client(async () => []), recordedDoors: none });
  assert.deepEqual(answer, { status: 'clear', spoken: duplicateLines().clear });
});

test('a search that fails: the could-not-check line, still clear', async () => {
  const failing = client(async () => {
    throw new Error('offline');
  });
  const answer = await checkDuplicate(DOOR, { client: failing, recordedDoors: none });
  assert.deepEqual(answer, { status: 'clear', spoken: duplicateLines().couldNotCheck });
});

// ---------------------------------------------------------------------------
// Dastak's own record, the second source (#300)
// ---------------------------------------------------------------------------

/** A door Dastak filed a few minutes ago, 12 m from DOOR. Synthetic. */
const FILED: RecordedDoor = {
  visitId: 'dastak-test-dup-1',
  householdId: 'HH-RECORD-1',
  lat: DOOR.lat + 0.0001,
  lng: DOOR.lng,
  distanceM: 11.1,
  recordedAt: '2026-12-23T09:55:00.000Z',
};

test("a door HCM's search missed but Dastak filed is a possible match", async () => {
  const answer = await checkDuplicate(DOOR, {
    client: client(async () => []),
    recordedDoors: async () => [FILED],
  });
  assert.equal(answer.status, 'possible_match');
  assert.equal(answer.match?.householdId, 'HH-RECORD-1');
  assert.equal(answer.spoken, duplicateLines().match);
});

test('HCM failing no longer hides a door Dastak filed', async () => {
  const failing = client(async () => {
    throw new Error('offline');
  });
  const answer = await checkDuplicate(DOOR, { client: failing, recordedDoors: async () => [FILED] });
  assert.equal(answer.status, 'possible_match');
});

test("HCM's household id wins when both sources find the door", async () => {
  const answer = await checkDuplicate(DOOR, {
    client: client(async () => [{ id: 'HH-HCM-1', distanceM: 11 }]),
    recordedDoors: async () => [FILED],
  });
  assert.equal(answer.match?.householdId, 'HH-HCM-1');
});

test('the record failing changes nothing when HCM answered', async () => {
  const broken = async (): Promise<RecordedDoor[]> => {
    throw new Error('dastak record unavailable');
  };
  const clear = await checkDuplicate(DOOR, { client: client(async () => []), recordedDoors: broken });
  assert.deepEqual(clear, { status: 'clear', spoken: duplicateLines().clear });
});

test('the record is asked within the widened radius, for the configured hours', async () => {
  let asked: { radiusM: number; since: string } | undefined;
  const now = Date.parse('2026-12-23T10:00:00.000Z');
  await checkDuplicate(
    { ...DOOR, accuracyM: 12 },
    {
      client: client(async () => []),
      now: () => now,
      recordedDoors: async (_lat, _lng, radiusM, since) => {
        asked = { radiusM, since };
        return [];
      },
    },
  );
  const hours = loadTenantConfig().duplicateRecordHours;
  assert.equal(asked?.radiusM, effectiveRadiusM(loadTenantConfig().duplicateRadiusM, 12));
  assert.equal(asked?.since, new Date(now - hours * 3_600_000).toISOString());
});

test('the log line says status and counts, never where the door is', async (t) => {
  const lines: string[] = [];
  t.mock.method(console, 'log', (...args: unknown[]) => void lines.push(args.join(' ')));
  await checkDuplicate(DOOR, { client: client(async () => []), recordedDoors: async () => [FILED] });
  const line = lines.find((l) => l.startsWith('duplicate check:'));
  assert.ok(line, 'no log line');
  assert.match(line, /status=possible_match_record_only hcm=0 record=1 ms=\d+$/);
  for (const secret of [String(DOOR.lat), String(DOOR.lng), FILED.householdId, FILED.visitId]) {
    assert.ok(!line.includes(secret), 'the log line carries a position or an id');
  }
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
