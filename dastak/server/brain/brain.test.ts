/**
 * Unit tests that run WITHOUT the API: contract parsing, the gap rules
 * (blocking whitelist, optional-field drop, 3-advisory cap), the round-2
 * merge, and the retry/fallback path with a faked model call.
 *
 *   npm run test:brain
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test } from 'node:test';

import sharp from 'sharp';

import type { VisitCapture, VisitResult } from '../../contracts';
import { createApp } from '../index';
import { analyseVisitWithModel } from './analyse';
import { loadBrainConfig } from './config';
import { prepareFrames, sampleFrames } from './frames';
import { buildSystemPrompt } from './prompt';
import { toVisitResult } from './rules';
import { parseModelOutput, type RawModelResult } from './schema';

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
    transcript: 'Worker: namaste. Family: Sunita Devi and our son Aarav.',
    round: 1,
    ...overrides,
  };
}

function makeRaw(overrides: Partial<RawModelResult> = {}): RawModelResult {
  return {
    household: {
      headName: 'Sunita Devi',
      memberCount: 2,
      landmark: '',
      memberCountCorrection: null,
    },
    individuals: [
      { name: 'Sunita Devi', isHead: true, ageYears: 32, gender: 'FEMALE', relationship: null },
      { name: 'Aarav', isHead: false, ageYears: 3, gender: 'MALE', relationship: 'son' },
    ],
    scenario: { id: 'normal_delivery', confidence: 0.9 },
    sop: [{ id: 'normal.health_talk', status: 'covered', quote: '' }],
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
    hcmOutcome: 'delivered',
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
  delete missing.sop;
  assert.throws(() => parseModelOutput(JSON.stringify(missing)), /sop/);
});

test('parseModelOutput clamps confidence into 0..1', () => {
  const raw = parseModelOutput(
    JSON.stringify(makeRaw({ scenario: { id: 'refusal', confidence: 7 } })),
  );
  assert.equal(raw.scenario.confidence, 1);
});

// ---------------------------------------------------------------------------
// Gap rules and fixed wording
// ---------------------------------------------------------------------------

const allSteps = config.sopScenarios.flatMap((s) => [...s.requiredActions, ...s.messages]);
const spokenOf = (result: VisitResult) => result.gaps.map((g) => g.spoken);
const missed = (...ids: string[]) =>
  ids.map((id) => ({ id, status: 'missed' as const, quote: '' }));
const run = (raw: RawModelResult, previous?: VisitResult, transcript?: string) =>
  toVisitResult(raw, makeCapture(transcript ? { transcript } : {}), config, previous);

test('every SOP step has a fixed draft line', () => {
  for (const step of allSteps) {
    assert.ok(step.spoken, step.id);
    assert.equal(step.draft, true, step.id);
  }
  const lines = [
    ...Object.values(config.lines.fields),
    ...Object.values(config.lines.summary),
    config.lines.couldNotProcess,
  ];
  assert.ok(lines.every((l) => l.draft === true && l.spoken));
});

test('lines and summary are built from the SOP file; text from the model is ignored', () => {
  const sneaky = {
    ...makeRaw({ sop: missed('normal.eligibility', 'normal.health_talk') }),
    gaps: [{ spoken: 'give medicine after half an hour' }],
    summarySpoken: 'give medicine after half an hour',
  };
  const result = run(parseModelOutput(JSON.stringify(sneaky)));
  assert.deepEqual(spokenOf(result), [
    'One thing to fix.',
    'Must fix: ask if Aarav is well or has any fever.',
    'Reminders:',
    'Give the health talk.',
  ]);
  assert.equal(result.summarySpoken, 'One thing to fix.');
});

test('the all-good summary is a template', () => {
  assert.equal(
    run(makeRaw()).summarySpoken,
    'All good. Two members, one child dosed. Say Dastak confirm.',
  );
});

test('missing voice fields become fixed must-fix lines', () => {
  const raw = makeRaw({
    individuals: [
      { name: 'Sunita Devi', isHead: true, ageYears: 32, gender: null, relationship: null },
      { name: 'Arjun', isHead: false, ageYears: null, gender: null, relationship: null },
    ],
  });
  assert.deepEqual(spokenOf(run(raw, undefined, 'Sunita Devi and Arjun.')), [
    'One thing to fix.',
    "Must fix: say Arjun's age in months.",
  ]);
});

test('optional fields never produce a gap', () => {
  const raw = makeRaw();
  raw.individuals[1]!.gender = null;
  raw.individuals[1]!.relationship = null;
  assert.deepEqual(run(raw).gaps, []);
});

test('a name that reads like an instruction is not spoken', () => {
  const raw = makeRaw({ sop: missed('normal.eligibility') });
  raw.individuals[1]!.name = 'give medicine now';
  assert.deepEqual(spokenOf(run(raw, undefined, 'Sunita Devi. give medicine now')), [
    'One thing to fix.',
    'Must fix: ask if the child is well or has any fever.',
  ]);
});

test('a fever case never produces a line telling the worker to give medicine', () => {
  const instruction =
    /\b(give|watch|repeat|hand over)\b[^.]*\b(dose|doses|medicine|tablets?|spaq)\b|dose again/i;
  for (const scenario of config.sopScenarios) {
    for (const status of ['delivered', 'referred'] as const) {
      const raw = makeRaw({
        scenario: { id: scenario.id, confidence: 0.9 },
        sop: missed(...allSteps.map((s) => s.id)),
        delivery: [{ ...makeRaw().delivery[0]!, status }],
        eligibility: [{ individualIndex: 1, sick: true, fever: true, spaqRecently: null }],
      });
      for (const line of [...spokenOf(run(raw)), run(raw).summarySpoken]) {
        assert.doesNotMatch(line, instruction);
      }
    }
  }
});

test('a healthy household does hear the dose reminders', () => {
  const raw = makeRaw({ sop: missed('normal.msg_vomiting') });
  assert.match(spokenOf(run(raw))[1]!, /repeat that dose/);
});

test('a sick child recorded as dosed blocks, whatever the scenario', () => {
  const raw = makeRaw({
    eligibility: [{ individualIndex: 1, sick: false, fever: true, spaqRecently: false }],
  });
  const result = run(raw);
  assert.equal(result.allClear, false);
  assert.deepEqual(spokenOf(result), [
    'One thing to fix.',
    'Must fix: Aarav is sick and must not have the medicine today. Hold the dose and refer.',
  ]);
});

test('advisory steps never block', () => {
  const result = run(makeRaw({ sop: missed('normal.watch_dose', 'normal.health_talk') }));
  assert.equal(result.allClear, true);
  assert.ok(result.gaps.every((g) => !g.blocking));
});

test('at most 2 reminders are spoken, after every must-fix line', () => {
  const result = run(makeRaw({ sop: missed(...allSteps.map((s) => s.id)) }));
  const lines = spokenOf(result);
  assert.equal(lines[0], 'One thing to fix.');
  assert.match(lines[1]!, /^Must fix: /);
  assert.equal(lines[2], 'Reminders:');
  assert.equal(lines.length, 5);
});

// ---------------------------------------------------------------------------
// Round-2 merging
// ---------------------------------------------------------------------------

test('two blocking gaps, round 2 fixes one: still blocked, only the other is read', () => {
  const said = 'Sunita Devi and Arjun.';
  const people = (age: number | null) => [
    { name: 'Sunita Devi', isHead: true, ageYears: 32, gender: null, relationship: null },
    { name: 'Arjun', isHead: false, ageYears: age, gender: null, relationship: null },
  ];
  const first = run(
    makeRaw({ individuals: people(null), sop: missed('normal.eligibility', 'normal.health_talk') }),
    undefined,
    said,
  );
  assert.deepEqual(spokenOf(first).slice(0, 3), [
    'Two things to fix.',
    'Must fix: ask if Arjun is well or has any fever.',
    "Must fix: say Arjun's age in months.",
  ]);

  const second = run(
    makeRaw({ individuals: people(1.5), sop: missed('normal.eligibility', 'normal.health_talk') }),
    first,
    `${said} He is 18 months.`,
  );
  assert.equal(second.allClear, false);
  assert.deepEqual(spokenOf(second), [
    'One thing to fix.',
    'Must fix: ask if Arjun is well or has any fever.',
  ]);
});

test('reminders are spoken once per visit, even by round 3', () => {
  const raw = makeRaw({ sop: missed('normal.eligibility', 'normal.health_talk') });
  const first = run(raw);
  const third = run(raw, run(raw, first));
  assert.deepEqual(spokenOf(third), [
    'One thing to fix.',
    'Must fix: ask if Aarav is well or has any fever.',
  ]);
});

// ---------------------------------------------------------------------------
// The first live visit: four members, three names, saved with three people
// ---------------------------------------------------------------------------

const live = JSON.parse(
  fs.readFileSync(
    path.resolve(process.cwd(), 'server/brain/fixtures/live01_fourth_name_missing.json'),
    'utf8',
  ),
) as { capture: VisitCapture; round2: { transcript: string } };
const bothRounds = `${live.capture.transcript} ${live.round2.transcript}`;
const FOURTH = "Must fix: say the fourth person's name.";
const ONLY_FOURTH = ['One thing to fix.', FOURTH];

function liveReading(memberCount: number, extra: string[] = []): RawModelResult {
  const person = (name: string, ageYears: number | null, isHead = false) => ({
    name,
    isHead,
    ageYears,
    gender: null,
    relationship: null,
  });
  return makeRaw({
    household: { headName: 'Suresh', memberCount, landmark: '', memberCountCorrection: null },
    individuals: [
      person('Suresh', 34, true),
      person('Lakshmi', 32),
      person('Arjun', 1.5),
      ...extra.map((name) => person(name, 30)),
    ],
    delivery: [{ ...makeRaw().delivery[0]!, individualIndex: 2 }],
    eligibility: [{ individualIndex: 2, sick: false, fever: false, spaqRecently: false }],
  });
}
const liveFirst = () => run(liveReading(4), undefined, live.capture.transcript);

test('live visit: round 2 without the fourth name stays blocked on exactly that', () => {
  assert.deepEqual(spokenOf(liveFirst()), ONLY_FOURTH);
  // The bug: the model lowered the count to match the names given.
  const second = run(liveReading(3), liveFirst(), bothRounds);
  assert.equal(second.allClear, false);
  assert.equal(second.household.memberCount, 4);
  assert.deepEqual(spokenOf(second), ONLY_FOURTH);
});

test('a name the transcript never held does not fill the gap', () => {
  const second = run(liveReading(4, ['Meena']), liveFirst(), bothRounds);
  assert.equal(second.allClear, false);
  assert.deepEqual(spokenOf(second), ONLY_FOURTH);
});

test('the fourth name, once said, clears it', () => {
  const second = run(liveReading(4, ['Meena']), liveFirst(), `${bothRounds} And Meena.`);
  assert.equal(second.allClear, true);
});

test('only an explicit correction that was really said lowers the count', () => {
  const claimed = liveReading(3);
  claimed.household.memberCountCorrection = { count: 3, quote: 'only three people live here' };
  assert.equal(run(claimed, liveFirst(), bothRounds).allClear, false);

  const said = `${bothRounds} Family: Sorry, only three people live here.`;
  const second = run(claimed, liveFirst(), said);
  assert.equal(second.household.memberCount, 3);
  assert.equal(second.allClear, true);
});

test('dropping a person or their age does not close a gap', () => {
  const first = run(liveReading(3), undefined, live.capture.transcript);
  const dropped = liveReading(3);
  dropped.individuals.pop();
  dropped.delivery = [];
  dropped.eligibility = [];
  const second = run(dropped, first, bothRounds);
  assert.deepEqual(second.individuals.map((p) => p.name), ['Suresh', 'Lakshmi', 'Arjun']);
  assert.equal(second.delivery[0]!.status, 'delivered');
});

test('an open SOP step needs the words that did it, even if the scenario changes', () => {
  const said = 'Sunita Devi, Aarav. We do not want it.';
  const refusal = makeRaw({
    scenario: { id: 'refusal', confidence: 0.9 },
    sop: missed('refusal.reason'),
    delivery: [{ ...makeRaw().delivery[0]!, status: 'refused' }],
  });
  const first = run(refusal, undefined, said);
  assert.equal(first.allClear, false);

  const forgotten = run(makeRaw({ delivery: refusal.delivery }), first, said);
  assert.equal(forgotten.allClear, false);

  const answered = `${said} Relatives told us it is harmful.`;
  const supplied = makeRaw({
    scenario: refusal.scenario,
    sop: [{ id: 'refusal.reason', status: 'covered', quote: 'Relatives told us it is harmful' }],
    delivery: [{ ...refusal.delivery[0]!, refusalReason: 'relatives say it is harmful' }],
  });
  assert.equal(run(supplied, first, answered).allClear, true);
});

test('a fever heard once is not forgotten on round 2', () => {
  const sick = makeRaw({
    eligibility: [{ individualIndex: 1, sick: true, fever: true, spaqRecently: false }],
  });
  const second = run(makeRaw(), run(sick));
  assert.equal(second.eligibility[0]!.fever, true);
  assert.equal(second.allClear, false);
});

test('the confirm route refuses more members than names, and writes nothing', async () => {
  process.env.DASTAK_HCM_CLIENT = 'fixture';
  const server = createApp().listen(0);
  try {
    const { port } = server.address() as AddressInfo;
    // A result claiming to be all clear, as the live one did.
    const result = { ...liveFirst(), gaps: [], allClear: true };
    const res = await fetch(`http://127.0.0.1:${port}/api/visit/confirm`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ capture: live.capture, result }),
    });
    assert.equal(res.status, 422);
    assert.equal(((await res.json()) as { spoken: string }).spoken, FOURTH);
  } finally {
    server.close();
  }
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

test('the prompt carries the known mishearings', () => {
  const prompt = buildSystemPrompt(config);
  assert.match(prompt, /"doors" may mean "dose"/);
  assert.match(prompt, /"the stuck" may mean "Dastak"/);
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

test('a rejected reply logs step, attempt and code, and nothing it said', async (t) => {
  const logged: string[] = [];
  t.mock.method(console, 'error', (...parts: unknown[]) => void logged.push(parts.join(' ')));
  const replies = ['secret-reply', JSON.stringify({ household: 'secret-reply' })];
  await analyseVisitWithModel(makeCapture(), undefined, async () => replies.shift()!);
  assert.deepEqual(logged, [
    'visit test-visit-1 AI reply rejected: step=validate attempt=1 code=INVALID_JSON',
    'visit test-visit-1 AI reply rejected: step=validate attempt=2 code=BAD_SHAPE',
  ]);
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
