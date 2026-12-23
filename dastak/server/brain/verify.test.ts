/**
 * Two engines, without the API: the fast answer goes out first, and the
 * thorough one decides at confirm - verified, refused with the fixed
 * "One more thing to fix" line, or unverified when it never answered.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import type { VisitCapture, VisitResult } from '../../contracts';
import { closeVisitStore, getVisit } from '../db/visits';
import { createApp } from '../index';
import type { ModelCall } from './analyse';
import { toCompact } from './compact';
import { loadBrainConfig, type BrainTenantConfig } from './config';
import type { RawModelResult } from './schema';
import { analyseWithVerify, forgetVerification, verifyBeforeFiling } from './verify';

const config: BrainTenantConfig = { ...loadBrainConfig('kb') };
config.brain = { ...config.brain, verify: true, verifyWaitMs: 2000 };

let visits = 0;
function makeCapture(): VisitCapture {
  visits += 1;
  return {
    visitId: `verify-test-${visits}`,
    workerId: 'worker-1',
    startedAt: '2026-12-22T09:00:00+05:30',
    endedAt: '2026-12-22T09:05:00+05:30',
    gps: { lat: 26.8467, lng: 80.9462, accuracyM: 8 },
    doorwayFrame: '',
    frames: [],
    transcript: 'Worker: namaste. Family: Sunita Devi and our son Aarav.',
    round: 1,
  };
}

function reading(memberCount = 2): string {
  const raw: RawModelResult = {
    household: { headName: 'Sunita Devi', memberCount, landmark: '', memberCountCorrection: null },
    individuals: [
      { name: 'Sunita Devi', isHead: true, ageYears: 32, gender: 'FEMALE', relationship: null },
      { name: 'Aarav', isHead: false, ageYears: 3, gender: 'MALE', relationship: 'son' },
    ],
    scenario: { id: 'normal_delivery', confidence: 0.9 },
    sop: [{ id: 'normal.health_talk', status: 'covered', quote: '' }],
    delivery: [
      {
        individualIndex: 1,
        product: 'SPAQ 2',
        status: 'delivered',
        referralReason: null,
        refusalReason: null,
        recipientName: null,
        referralQuote: null,
        packGiven: null,
      },
    ],
    eligibility: [{ individualIndex: 1, sick: false, fever: false, spaqRecently: false }],
    photos: { dosesSeen: null, unclear: false },
    hcmOutcome: 'delivered',
  };
  return JSON.stringify(toCompact(raw));
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A model that answers by engine: fast at once, thorough as told. */
function engines(thorough: () => Promise<string>, fast: () => Promise<string> = async () => reading()): ModelCall {
  return (_system, _content, _note, _meter, engine) => (engine.name === 'fast' ? fast() : thorough());
}

async function analyse(capture: VisitCapture, call: ModelCall, using = config): Promise<VisitResult> {
  const outcome = await analyseWithVerify(capture, undefined, using, call);
  assert.ok(outcome.usable);
  return outcome.result;
}

test('the fast answer goes out before the thorough one has finished', async () => {
  const capture = makeCapture();
  let thoroughDone = false;
  const result = await analyse(
    capture,
    engines(async () => {
      await wait(80);
      thoroughDone = true;
      return reading();
    }),
  );
  assert.equal(thoroughDone, false);
  assert.equal(result.allClear, true);

  assert.deepEqual(await verifyBeforeFiling(capture.visitId, result, config), { status: 'verified' });
  assert.equal(thoroughDone, true);
  forgetVerification(capture.visitId);
});

test('a blocking gap only the thorough engine saw refuses confirm with the fixed line', async () => {
  const capture = makeCapture();
  // Thorough heard three people; two were named.
  const result = await analyse(capture, engines(async () => reading(3)));
  assert.equal(result.allClear, true);

  const check = await verifyBeforeFiling(capture.visitId, result, config);
  assert.equal(check.status, 'refused');
  const [line] = (check as { lines: string[] }).lines;
  const prefix = config.lines.visit.oneMore.spoken.replace('{line}', '');
  assert.ok(line!.startsWith(prefix));
  assert.doesNotMatch(line!, /Must fix/);
  // The rest is the gap's own fixed template, nothing the model wrote.
  const gap = config.lines.fields.name.spoken.replace('{ordinal}', 'third');
  assert.equal(line, `${prefix}${gap}`);
  forgetVerification(capture.visitId);
});

test('thorough failing, or never asked, files the visit unverified', async () => {
  const capture = makeCapture();
  const result = await analyse(
    capture,
    engines(async () => {
      throw new Error('boom');
    }),
  );
  assert.deepEqual(await verifyBeforeFiling(capture.visitId, result, config), { status: 'unverified' });
  forgetVerification(capture.visitId);
  assert.deepEqual(await verifyBeforeFiling('never-analysed', result, config), { status: 'unverified' });
});

test('thorough not answering inside the save budget files the visit unverified', async () => {
  const capture = makeCapture();
  const quick = { ...config, brain: { ...config.brain, verifyWaitMs: 20 } };
  const result = await analyse(
    capture,
    engines(async () => {
      await wait(150);
      return reading(3);
    }),
    quick,
  );
  const started = Date.now();
  assert.deepEqual(await verifyBeforeFiling(capture.visitId, result, quick), { status: 'unverified' });
  assert.ok(Date.now() - started < 140);
  forgetVerification(capture.visitId);
});

test('when the fast engine gives nothing usable, the worker gets the thorough answer', async () => {
  const capture = makeCapture();
  const result = await analyse(
    capture,
    engines(async () => reading(3), async () => 'not json'),
  );
  assert.equal(result.allClear, false);
  assert.equal(result.household.memberCount, 3);
  forgetVerification(capture.visitId);
});

test('a later round continues the thorough engine from its own earlier round', async () => {
  const capture = makeCapture();
  const first = await analyse(capture, engines(async () => reading(3)));
  await wait(10);

  // Round 2: both engines now read two people. The thorough engine's own
  // earlier count of three stands (no correction was said), so its gap is
  // still open; continued from the fast result it would have vanished.
  const outcome = await analyseWithVerify({ ...capture, round: 2 }, first, config, engines(async () => reading()));
  assert.ok(outcome.usable);
  assert.equal(outcome.result.allClear, true);
  const check = await verifyBeforeFiling(capture.visitId, outcome.result, config);
  assert.equal(check.status, 'refused');
  forgetVerification(capture.visitId);
});

test('confirm: refused with 422 and the fixed line, then filed and marked', async () => {
  process.env.DASTAK_HCM_CLIENT = 'fixture';
  process.env.BRAIN_VERIFY = 'on';
  process.env.DASTAK_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dastak-')), 'v.db');
  const live = loadBrainConfig();
  const server = createApp().listen(0);
  try {
    const { port } = server.address() as AddressInfo;
    const confirm = (capture: VisitCapture, result: VisitResult) =>
      fetch(`http://127.0.0.1:${port}/api/visit/confirm`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ capture, result }),
      });

    // Thorough disagrees: nothing is written.
    const refused = makeCapture();
    const fast = await analyse(refused, engines(async () => reading(3)), live);
    const no = await confirm(refused, fast);
    assert.equal(no.status, 422);
    const body = (await no.json()) as { spoken: string; blockers: string[] };
    assert.ok(body.spoken.startsWith(live.lines.visit.oneMore.spoken.replace('{line}', '')));
    assert.equal(getVisit(refused.visitId), null);
    forgetVerification(refused.visitId);

    // Thorough agrees: filed, marked verified.
    const agreed = makeCapture();
    const yes = await confirm(agreed, await analyse(agreed, engines(async () => reading()), live));
    assert.equal(yes.status, 200);
    assert.equal(((await yes.json()) as { verification: string }).verification, 'verified');
    assert.equal(getVisit(agreed.visitId)!.verification, 'verified');

    // Thorough failed: filed on the fast result, marked unverified.
    const alone = makeCapture();
    const failing = engines(async () => {
      throw new Error('boom');
    });
    const ok = await confirm(alone, await analyse(alone, failing, live));
    assert.equal(ok.status, 200);
    assert.equal(getVisit(alone.visitId)!.verification, 'unverified');

    // One engine: no mark at all.
    process.env.BRAIN_VERIFY = 'off';
    const single = makeCapture();
    const plain = await confirm(single, await analyse(single, engines(async () => reading()), live));
    assert.equal(plain.status, 200);
    assert.equal(getVisit(single.visitId)!.verification, null);
    forgetVerification(single.visitId);
  } finally {
    server.close();
    closeVisitStore();
    delete process.env.DASTAK_DB_PATH;
    delete process.env.BRAIN_VERIFY;
  }
});
