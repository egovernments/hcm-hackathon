import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

import { TEST_HOUSEHOLD, sampleCapture } from '../sample-visit.js';
import { ServerChecks } from '../server-checks.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const GPS = { lat: 12.9, lng: 77.6, accuracyM: 12 };
const ANALYSED = { scenario: { id: 'normal_delivery' }, allClear: true, summarySpoken: 'Filed.' };

function checks(replies, gps = GPS) {
  const calls = [];
  const fetch = async (path, init) => {
    calls.push({ path, body: init.body ? JSON.parse(init.body) : undefined });
    const reply = replies.shift();
    if (reply instanceof Error) throw reply;
    return reply;
  };
  return { calls, checks: new ServerChecks({ fetch, getGps: async () => gps }) };
}

test('the sample visit is the H1 fixture', () => {
  const fixture = JSON.parse(
    fs.readFileSync(
      new URL('../../../server/brain/fixtures/h01_normal_delivery_sop_followed.json', import.meta.url),
      'utf8',
    ),
  ).capture;
  const sample = sampleCapture('id');
  for (const key of ['workerId', 'gps', 'round', 'transcript']) {
    assert.deepEqual(sample[key], fixture[key], key);
  }
});

test('S1 passes only when every dependency is ok', async () => {
  const health = (database) =>
    json({ dependencies: { hcm: { status: 'ok' }, database: { status: database } } });
  const t = checks([health('ok'), health('unreachable'), json({}), new TypeError('offline')]);
  assert.equal((await t.checks.run('S1')).pass, true);
  const bad = await t.checks.run('S1');
  assert.equal(bad.pass, false);
  assert.deepEqual(bad.lines, ['hcm: ok', 'database: unreachable']);
  assert.equal((await t.checks.run('S1')).pass, false);
  assert.deepEqual((await t.checks.run('S1')).lines, ['No answer from the server.']);
});

test('S2 sends the phone GPS and fails when the check did not run', async () => {
  const t = checks([
    json({ status: 'clear', spoken: 'Clear, go ahead.' }),
    json({ status: 'clear', spoken: "Couldn't check for repeats. Go ahead." }),
  ]);
  const good = await t.checks.run('S2');
  assert.equal(good.pass, true);
  assert.equal(good.lines[0], 'Spoken: “Clear, go ahead.”');
  assert.deepEqual(t.calls[0].body, GPS);
  assert.equal((await t.checks.run('S2')).pass, false);
  assert.equal((await checks([], null).checks.run('S2')).pass, false);
});

test('S3 passes on a possible match at the test household', async () => {
  const t = checks([
    json({ status: 'possible_match', spoken: 'Visited.' }),
    json({ status: 'clear', spoken: 'Clear, go ahead.' }),
  ]);
  assert.equal((await t.checks.run('S3')).pass, true);
  assert.deepEqual(t.calls[0].body, TEST_HOUSEHOLD);
  assert.equal((await t.checks.run('S3')).pass, false);
});

test('S4 passes only for an all-clear normal delivery, and S5 sends exactly that', async () => {
  const household = { id: 'hh-1', clientReferenceId: 'dastak-x' };
  const t = checks([
    json({ ...ANALYSED, allClear: false }),
    json(ANALYSED),
    json({ household, dastakRecordSaved: true }),
  ]);
  assert.equal((await t.checks.run('S4')).pass, false);
  assert.equal(t.checks.canConfirm, false);
  assert.equal((await t.checks.run('S5')).pass, false);
  assert.equal(t.calls.length, 1, 'S5 wrote nothing without a passing S4');

  const analysed = await t.checks.run('S4');
  assert.equal(analysed.pass, true);
  assert.match(analysed.lines[0], /^Took \d+\.\d s\.$/);
  const saved = await t.checks.run('S5');
  assert.equal(saved.pass, true);
  assert.equal(saved.lines[0], 'Household ID: hh-1');
  assert.equal(t.calls[2].path, '/api/visit/confirm');
  assert.deepEqual(t.calls[2].body, { capture: t.calls[1].body, result: ANALYSED });
  assert.notEqual(t.calls[0].body.visitId, t.calls[1].body.visitId);
});

test('S6 skips Test Fernandes, reusing the id until it succeeds', async () => {
  const t = checks([
    json({ error: 'x', spoken: "Couldn't save to HCM." }, 502),
    json({ household: { id: 'hh-2' } }),
    json({ household: { id: 'hh-3' } }),
  ]);
  const failed = await t.checks.run('S6');
  assert.equal(failed.pass, false);
  assert.equal(failed.lines[0], "The server answered 502: Couldn't save to HCM.");
  assert.equal((await t.checks.run('S6')).pass, true);
  await t.checks.run('S6');
  const ids = t.calls.map((call) => call.body.visitId);
  assert.equal(ids[0], ids[1]);
  assert.notEqual(ids[1], ids[2]);
  assert.equal(t.calls[0].body.headName, 'Test Fernandes');
  assert.ok(ids.every((id) => id.length <= 48));
});
