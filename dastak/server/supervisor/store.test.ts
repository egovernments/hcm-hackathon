import assert from 'node:assert/strict';
import { after, afterEach, describe, test } from 'node:test';

import { BACKENDS, resetBackend, useBackend } from '../db/fakePg.test-helpers';
import { evidence, skip } from './fixtures.test-helpers';
import { evidenceOnDays, getEvidence, saveEvidence } from './store';

after(resetBackend);

for (const kind of BACKENDS) {
  describe(`the evidence store on ${kind}`, () => {
    afterEach(resetBackend);

    test('saves, reads back and folds a later stage into the same row', async () => {
      await useBackend(kind);
      const analysed = evidence({ visitId: 'ev-1', stage: 'analysed', doorwayDhash: 'abcd1234abcd1234' });
      await saveEvidence(analysed);
      const confirmed = await saveEvidence(evidence({ visitId: 'ev-1', stage: 'confirmed', doorwayDhash: null }));
      assert.equal(confirmed?.stage, 'confirmed');
      assert.deepEqual(await getEvidence('ev-1'), confirmed);
      assert.equal(await getEvidence('ev-none'), null);
    });

    test('lists the asked days only, oldest first', async () => {
      await useBackend(kind);
      await saveEvidence(evidence({ visitId: 'ev-late', startedAt: '2026-12-23T07:00:00.000Z' }));
      await saveEvidence(evidence({ visitId: 'ev-early', startedAt: '2026-12-23T04:00:00.000Z' }));
      await saveEvidence(skip({ visitId: 'ev-old', endedAt: '2000-01-01T05:00:00.000Z' }));
      assert.deepEqual(
        (await evidenceOnDays(['2026-12-23'])).map((e) => e.visitId),
        ['ev-early', 'ev-late'],
      );
      assert.equal((await evidenceOnDays(['2026-12-23', '2000-01-01'])).length, 3);
      assert.deepEqual(await evidenceOnDays([]), []);
    });
  });
}

test('evidence never throws when the team database does not answer', async () => {
  const pool = await useBackend('postgres');
  pool!.down = true;
  assert.equal(await saveEvidence(evidence()), null);
  assert.equal(await getEvidence('visit-0001'), null);
  assert.deepEqual(await evidenceOnDays(['2026-12-23']), []);
});
