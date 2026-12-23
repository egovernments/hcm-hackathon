import assert from 'node:assert/strict';
import test from 'node:test';
import { endpointOf, NAME_PREFIX, rewriteBody, WORKER_ID } from './rewrite.ts';

test('analyse gains only the worker id: the brain hears names as spoken', () => {
  const body = { visitId: 'v', workerId: '', transcript: 'Suresh lives here' };
  assert.deepEqual(rewriteBody('analyse', body), { ...body, workerId: WORKER_ID });
});

test('confirm gains the worker id and the test prefix on every name', () => {
  const body = {
    capture: { visitId: 'v', workerId: '' },
    result: {
      household: { headName: 'Suresh' },
      individuals: [{ name: 'Suresh' }, { name: `${NAME_PREFIX}Lakshmi` }, { name: '' }],
      delivery: [{ individualIndex: 0, recipientName: 'Geeta' }, { individualIndex: 1 }],
    },
  };
  const out = rewriteBody('confirm', body) as typeof body;
  assert.equal(out.capture.workerId, WORKER_ID);
  assert.equal(out.result.household.headName, 'dastak-e2e-Suresh');
  assert.deepEqual(
    out.result.individuals.map((p) => p.name),
    ['dastak-e2e-Suresh', 'dastak-e2e-Lakshmi', ''],
  );
  assert.equal(out.result.delivery[0]!.recipientName, 'dastak-e2e-Geeta');
  assert.equal(body.result.household.headName, 'Suresh', 'the original body is not changed');
});

test('skip gains the worker id and a prefixed head name', () => {
  const out = rewriteBody('skip', { visitId: 'v', workerId: '', headName: 'Ramesh' }) as Record<string, unknown>;
  assert.equal(out.workerId, WORKER_ID);
  assert.equal(out.headName, 'dastak-e2e-Ramesh');
});

test('only the four visit endpoints are recognised', () => {
  assert.equal(endpointOf('https://x.org/api/visit/confirm'), 'confirm');
  assert.equal(endpointOf('https://x.org/api/duplicate/check'), 'duplicate');
  assert.equal(endpointOf('https://x.org/api/voice/token'), null);
});
