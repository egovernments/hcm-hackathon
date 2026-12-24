import assert from 'node:assert/strict';
import { after, afterEach, describe, test } from 'node:test';

import { BACKENDS, resetBackend, useBackend } from './fakePg.test-helpers';
import { getVisit, recentDoorsNear, recentVisits, saveVisit, visitStoreError, type StoredVisit } from './visits';

/** A synthetic visit. No real door, person or place. */
function stored(over: Partial<StoredVisit> = {}): StoredVisit {
  return {
    visitId: 'dastak-test-store-1',
    kind: 'visit',
    workerId: 'worker-1',
    recordedAt: '2026-12-23T05:00:00.000Z',
    lat: 12.93641234,
    lng: 77.61912345,
    scenarioId: 'refusal_sop_followed',
    hcmOutcome: 'Unable to Deliver',
    skipReason: null,
    skipSpokenReason: null,
    headName: 'Test Head',
    children: [
      { individualIndex: 1, name: 'Test Child', status: 'refused', refusalReason: 'afraid of side effects' },
    ],
    sop: [],
    sopBreaches: [],
    result: null,
    hcmRefs: { 'dastak-test-store-1-hh': 'HH-1' },
    sentRefs: { household: ['dastak-test-store-1-hh'] },
    ...over,
  };
}

after(resetBackend);

for (const kind of BACKENDS) {
  describe(`the visit record on ${kind}`, () => {
    afterEach(resetBackend);

    test('a saved visit reads back field for field, coordinates exact', async () => {
      await useBackend(kind);
      assert.equal(await saveVisit(stored()), true);
      assert.deepEqual(await getVisit('dastak-test-store-1'), stored());
      assert.equal(await visitStoreError(), null);
    });

    test('a skip keeps its reasons and its nulls', async () => {
      await useBackend(kind);
      const skip = stored({
        visitId: 'dastak-test-skip-1',
        kind: 'skip',
        scenarioId: null,
        skipReason: 'closed',
        skipSpokenReason: 'nobody home',
        children: [],
      });
      assert.equal(await saveVisit(skip), true);
      assert.deepEqual(await getVisit('dastak-test-skip-1'), skip);
    });

    test('a resend replaces the earlier record rather than adding one', async () => {
      await useBackend(kind);
      await saveVisit(stored({ hcmRefs: {} }));
      await saveVisit(stored({ sopBreaches: ['sick child dosed'] }));
      const all = await recentVisits();
      assert.equal(all.length, 1);
      assert.deepEqual(all[0]!.sopBreaches, ['sick child dosed']);
      assert.deepEqual(all[0]!.hcmRefs, stored().hcmRefs);
    });

    test('doors filed nearby in the window are found, closest first, with their household id', async () => {
      await useBackend(kind);
      const at = (lat: number, lng: number, visitId: string, recordedAt: string, hcmRefs = {}) =>
        saveVisit(stored({ visitId, lat, lng, recordedAt, hcmRefs }));
      const base = stored();
      // 11 m north, filed an hour ago; its household id is in its refs.
      await at(base.lat + 0.0001, base.lng, 'dastak-test-near-1', '2026-12-23T09:00:00.000Z', {
        'dastak-test-near-1-hh': 'HH-NEAR-1',
      });
      // 22 m north, a revisit: the household ref is the first visit's.
      await at(base.lat + 0.0002, base.lng, 'dastak-test-near-2', '2026-12-23T09:30:00.000Z', {
        'dastak-test-first-hh': 'HH-FIRST',
        'dastak-test-near-2-i0': 'IND-1',
      });
      // 111 m north: outside the radius.
      await at(base.lat + 0.001, base.lng, 'dastak-test-far', '2026-12-23T09:30:00.000Z');
      // Right here, but filed before the window opened.
      await at(base.lat, base.lng, 'dastak-test-old', '2026-12-22T05:00:00.000Z');
      // A save with no fix, filed at 0,0.
      await at(0, 0, 'dastak-test-nofix', '2026-12-23T09:30:00.000Z');

      const doors = await recentDoorsNear(base.lat, base.lng, 42, '2026-12-23T04:00:00.000Z');
      assert.deepEqual(
        doors.map((d) => [d.visitId, d.householdId]),
        [
          ['dastak-test-near-1', 'HH-NEAR-1'],
          ['dastak-test-near-2', 'HH-FIRST'],
        ],
      );
      assert.ok(Math.abs(doors[0]!.distanceM - 11.1) < 0.5);
      assert.deepEqual(await recentDoorsNear(0.5, 0.5, 42, '2026-12-23T04:00:00.000Z'), []);
    });

    test('recent visits come newest first, up to the limit', async () => {
      await useBackend(kind);
      for (const [i, at] of ['05:00', '07:00', '06:00'].entries()) {
        await saveVisit(stored({ visitId: `dastak-test-r-${i}`, recordedAt: `2026-12-23T${at}:00.000Z` }));
      }
      assert.deepEqual(
        (await recentVisits(2)).map((v) => v.visitId),
        ['dastak-test-r-1', 'dastak-test-r-2'],
      );
      assert.equal(await getVisit('dastak-test-unknown'), null);
    });
  });
}

describe('the visit record when the team database does not answer', () => {
  afterEach(resetBackend);

  test('nothing throws: the save says false, reads come back empty, the error is a code', async () => {
    const pool = await useBackend('postgres');
    pool!.down = true;
    assert.equal(await saveVisit(stored()), false);
    assert.equal(await getVisit('dastak-test-store-1'), null);
    assert.deepEqual(await recentVisits(), []);
    assert.equal(await visitStoreError(), 'ECONNREFUSED');
  });

  test('a database that drops after opening fails the write, not the request', async () => {
    const pool = await useBackend('postgres');
    assert.equal(await saveVisit(stored()), true);
    pool!.down = true;
    assert.equal(await saveVisit(stored()), false);
    assert.equal(await getVisit('dastak-test-store-1'), null);
  });
});
