/**
 * Unit tests that run WITHOUT the API: contract parsing, the gap rules
 * (blocking whitelist, optional-field drop, 3-advisory cap), the round-2
 * merge, and the retry/fallback path with a faked model call.
 *
 *   npm run test:brain
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import sharp from 'sharp';

import type { VisitCapture, VisitResult } from '../../contracts';
import { analyseVisitWithModel } from './analyse';
import { loadBrainConfig } from './config';
import { prepareFrames, sampleFrames } from './frames';
import { capAdvisory, dropRepeatedAdvisory, enforceGapRules, toVisitResult } from './rules';
import { parseModelOutput, type RawGap, type RawModelResult } from './schema';

const config = loadBrainConfig('kb');

function makeCapture(overrides: Partial<VisitCapture> = {}): VisitCapture {
  return {
    visitId: 'test-visit-1',
    workerId: 'worker-1',
    startedAt: '2026-12-22T09:00:00+05:30',
    endedAt: '2026-12-22T09:05:00+05:30',
    gps: { lat: 26.8467, lng: 80.9462, accuracyM: 8 },
    doorwayFrame: '',
    frames: [],
    transcript: 'Worker: namaste. Caregiver: namaste.',
    round: 1,
    ...overrides,
  };
}

function makeRaw(overrides: Partial<RawModelResult> = {}): RawModelResult {
  return {
    household: { headName: 'Sunita Devi', memberCount: 5, landmark: '' },
    individuals: [
      { name: 'Sunita Devi', isHead: true, ageYears: 32, gender: 'FEMALE', relationship: null },
      { name: 'Aarav', isHead: false, ageYears: 3, gender: 'MALE', relationship: 'son' },
    ],
    scenario: { id: 'normal_delivery', confidence: 0.9 },
    sop: [
      {
        item: 'Give the health talk',
        kind: 'action',
        status: 'covered',
      },
    ],
    delivery: [
      {
        individualIndex: 1,
        product: 'child dose',
        status: 'delivered',
        referralReason: null,
        refusalReason: null,
        recipientName: null,
      },
    ],
    eligibility: [{ individualIndex: 1, sick: false, fever: false, spaqRecently: false }],
    gaps: [],
    hcmOutcome: 'delivered',
    summarySpoken: 'Five people, head Sunita Devi, one child dosed. Say Dastak confirm.',
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Contract parsing
// ---------------------------------------------------------------------------

test('parseModelOutput accepts a valid payload', () => {
  const raw = parseModelOutput(JSON.stringify(makeRaw()));
  assert.equal(raw.household.headName, 'Sunita Devi');
  assert.equal(raw.individuals.length, 2);
  assert.equal(raw.scenario.id, 'normal_delivery');
});

test('parseModelOutput rejects non-JSON, bad enums and missing fields', () => {
  assert.throws(() => parseModelOutput('the dog ate the json'), /not valid JSON/);
  assert.throws(
    () => parseModelOutput(JSON.stringify({ ...makeRaw(), hcmOutcome: 'vanished' })),
    /hcmOutcome/,
  );
  const missing = makeRaw() as unknown as Record<string, unknown>;
  delete missing.gaps;
  assert.throws(() => parseModelOutput(JSON.stringify(missing)), /gaps/);
});

test('parseModelOutput clamps confidence into 0..1', () => {
  const raw = parseModelOutput(
    JSON.stringify(makeRaw({ scenario: { id: 'refusal', confidence: 7 } })),
  );
  assert.equal(raw.scenario.confidence, 1);
});

// ---------------------------------------------------------------------------
// Gap rules
// ---------------------------------------------------------------------------

function gap(partial: Partial<RawGap>): RawGap {
  return {
    type: 'sop',
    blocking: false,
    priority: 3,
    spoken: 'say the thing',
    field: null,
    item: null,
    ...partial,
  };
}

test('optional-field gaps are dropped outright', () => {
  const scenario = config.sopScenarios.find((s) => s.id === 'normal_delivery');
  const out = enforceGapRules(
    [
      gap({ type: 'mandatory_field', blocking: true, field: 'gender', spoken: 'ask the gender' }),
      gap({ type: 'mandatory_field', blocking: true, field: 'age', spoken: 'ask the age' }),
    ],
    config,
    scenario,
  );
  assert.equal(out.length, 1);
  assert.equal(out[0]!.field, 'age');
  assert.equal(out[0]!.blocking, true);
});

test('sop gaps block only when the SOP file marks the step ifMissed blocking', () => {
  const scenario = config.sopScenarios.find((s) => s.id === 'refusal')!;
  const blockingItem = scenario.requiredActions.find((s) => s.ifMissed === 'blocking')!.item;
  const advisoryItem = scenario.messages[0]!.item;
  const out = enforceGapRules(
    [
      gap({ type: 'sop', blocking: true, item: blockingItem, spoken: 'ask why they refused' }),
      gap({ type: 'sop', blocking: true, item: advisoryItem, spoken: 'mention the health post' }),
    ],
    config,
    scenario,
  );
  assert.equal(out[0]!.blocking, true);
  assert.equal(out[1]!.blocking, false);
});

test('dose watched and health talk are advisory: no delivery checklist in HCM for this campaign', () => {
  const scenario = config.sopScenarios.find((s) => s.id === 'normal_delivery')!;
  const dose = scenario.requiredActions.find((s) => s.item.includes('watched by the worker'))!;
  const talk = scenario.requiredActions.find((s) => s.item === 'Give the health talk')!;
  assert.equal(dose.ifMissed, 'advisory');
  assert.equal(talk.ifMissed, 'advisory');
  const out = enforceGapRules(
    [
      gap({ type: 'sop', blocking: true, item: dose.item, spoken: 'watch the dose' }),
      gap({ type: 'sop', blocking: true, item: talk.item, spoken: 'give the health talk' }),
    ],
    config,
    scenario,
  );
  assert.deepEqual(out.map((g) => g.blocking), [false, false]);
});

test('delivery and evidence gaps never block', () => {
  const out = enforceGapRules(
    [
      gap({ type: 'delivery', blocking: true, spoken: 'counts do not match' }),
      gap({ type: 'evidence', blocking: true, spoken: 'camera did not catch it' }),
    ],
    config,
    config.sopScenarios[0],
  );
  assert.deepEqual(out.map((g) => g.blocking), [false, false]);
});

test('at most 3 advisory gaps are spoken, by priority, blocking all kept', () => {
  const out = capAdvisory([
    gap({ priority: 4, spoken: 'advisory p4' }),
    gap({ priority: 2, spoken: 'advisory p2 a' }),
    gap({ type: 'mandatory_field', blocking: true, priority: 1, field: 'age', spoken: 'blocking' }),
    gap({ priority: 3, spoken: 'advisory p3' }),
    gap({ priority: 2, spoken: 'advisory p2 b' }),
  ]);
  assert.equal(out.length, 4);
  assert.equal(out[0]!.blocking, true);
  assert.deepEqual(
    out.slice(1).map((g) => g.priority),
    [2, 2, 3],
  );
});

// ---------------------------------------------------------------------------
// Round-2 merging
// ---------------------------------------------------------------------------

test('advisory gaps already spoken are not repeated; blocking persists', () => {
  const capture = makeCapture();
  const previousRaw = makeRaw({
    gaps: [
      gap({ type: 'mandatory_field', blocking: true, priority: 1, field: 'age', spoken: 'How old is the baby?' }),
      gap({ type: 'sop', blocking: false, priority: 3, item: null, spoken: 'Next time mention the health post.' }),
    ],
  });
  const previous = toVisitResult(previousRaw, capture, config);
  assert.equal(previous.allClear, false);
  assert.equal(previous.gaps.length, 2);

  // Round 2: the model still flags the unresolved blocking gap and repeats
  // the same advisory - the repeat must disappear, the blocking must stay.
  const merged = dropRepeatedAdvisory(previousRaw.gaps, previous);
  assert.equal(merged.length, 1);
  assert.equal(merged[0]!.blocking, true);
});

test('allClear flips to true once nothing blocking remains', () => {
  const capture = makeCapture({ round: 2 });
  const previous = toVisitResult(
    makeRaw({
      gaps: [gap({ type: 'mandatory_field', blocking: true, priority: 1, field: 'name', spoken: 'What is her name?' })],
    }),
    capture,
    config,
  );
  assert.equal(previous.allClear, false);

  const round2 = toVisitResult(makeRaw({ gaps: [] }), capture, config, previous);
  assert.equal(round2.allClear, true);
  assert.equal(round2.gaps.length, 0);
});

test('toVisitResult normalises products to the configured names and keeps eligibility', () => {
  const result = toVisitResult(makeRaw(), makeCapture(), config);
  assert.equal(result.delivery[0]!.product, 'SPAQ 2'); // "child dose" is a SPAQ 2 alias
  assert.equal(result.delivery[0]!.individualIndex, 1);
  assert.deepEqual(result.eligibility, [
    { individualIndex: 1, sick: false, fever: false, spaqRecently: false },
  ]);
  assert.equal(result.household.lat, 26.8467);
});

test('parseModelOutput rejects a delivery line pointing at no individual', () => {
  const bad = makeRaw();
  bad.delivery[0]!.individualIndex = 9;
  assert.throws(() => parseModelOutput(JSON.stringify(bad)), /individualIndex/);
});

// ---------------------------------------------------------------------------
// Frame budget (config.frames: at most maxPerVisit frames, longSidePx long side)
// ---------------------------------------------------------------------------

test('sampleFrames picks evenly, first and last always kept', () => {
  const fifteen = Array.from({ length: 15 }, (_, i) => `f${i}`);
  assert.deepEqual(sampleFrames(fifteen, 8), ['f0', 'f2', 'f4', 'f6', 'f8', 'f10', 'f12', 'f14']);
  const three = ['a', 'b', 'c'];
  assert.deepEqual(sampleFrames(three, 8), three); // fewer than the cap: all kept
  assert.deepEqual(sampleFrames(fifteen, 2), ['f0', 'f14']);
});

test('prepareFrames enforces the configured budget: count capped, frames downscaled', async () => {
  assert.equal(config.frames.maxPerVisit, 8);
  assert.equal(config.frames.longSidePx, 768);

  const big = (
    await sharp({
      create: { width: 1280, height: 720, channels: 3, background: { r: 80, g: 120, b: 60 } },
    })
      .jpeg()
      .toBuffer()
  ).toString('base64');
  const small = (
    await sharp({
      create: { width: 320, height: 240, channels: 3, background: { r: 10, g: 20, b: 30 } },
    })
      .jpeg()
      .toBuffer()
  ).toString('base64');

  const out = await prepareFrames([big, '', small, ...Array(12).fill(big)], config.frames);
  assert.equal(out.length, config.frames.maxPerVisit);

  const meta = await sharp(Buffer.from(out[0]!, 'base64')).metadata();
  assert.equal(Math.max(meta.width!, meta.height!), config.frames.longSidePx);

  // A frame already inside the budget passes through byte-identical.
  const untouched = await prepareFrames([small], config.frames);
  assert.equal(untouched[0], small);
});

// ---------------------------------------------------------------------------
// Retry and fallback (faked model call - no API)
// ---------------------------------------------------------------------------

test('invalid output is retried once, then the good answer is used', async () => {
  let calls = 0;
  const result = await analyseVisitWithModel(makeCapture(), undefined, async () => {
    calls += 1;
    return calls === 1 ? 'not json at all' : JSON.stringify(makeRaw());
  });
  assert.equal(calls, 2);
  assert.equal(result.household.headName, 'Sunita Devi');
  assert.equal(result.allClear, true);
});

test('two unusable outputs return the safe fallback result', async () => {
  let calls = 0;
  const result = await analyseVisitWithModel(makeCapture(), undefined, async () => {
    calls += 1;
    return '{"nope": true}';
  });
  assert.equal(calls, 2);
  assert.equal(result.allClear, false);
  assert.equal(result.gaps.length, 1);
  assert.match(result.gaps[0]!.spoken, /Dastak done again/);
});

test('an unknown scenario id counts as invalid output', async () => {
  const bad = JSON.stringify(makeRaw({ scenario: { id: 'bed_net_delivery', confidence: 0.9 } }));
  const good = JSON.stringify(makeRaw());
  let calls = 0;
  const result = await analyseVisitWithModel(makeCapture(), undefined, async () => {
    calls += 1;
    return calls === 1 ? bad : good;
  });
  assert.equal(calls, 2);
  assert.equal(result.scenario.id, 'normal_delivery');
});
