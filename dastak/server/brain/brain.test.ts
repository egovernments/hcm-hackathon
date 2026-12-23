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
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import sharp from 'sharp';

import type { VisitCapture, VisitResult } from '../../contracts';
import { closeVisitStore, getVisit } from '../db/visits';
import { createApp } from '../index';
import { analyseVisitWithModel } from './analyse';
import { buildCompactSchema, parseCompactOutput, toCompact } from './compact';
import { loadBrainConfig } from './config';
import { prepareFrames, sampleFrames } from './frames';
import { buildSystemPrompt, cachedSystem } from './prompt';
import { filingBlockers, sopContradictsDelivery, toVisitResult } from './rules';
import { parseModelOutput, type RawModelResult } from './schema';
import { setTimingSink, type RoundTiming } from './timing';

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
        referralQuote: null,
        packGiven: null,
        absentQuote: null,
      },
    ],
    photos: { dosesSeen: null, unclear: false },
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
const stepItem = (id: string) => allSteps.find((s) => s.id === id)!.item;
const spokenOf = (result: VisitResult) => result.gaps.map((g) => g.spoken);
const missed = (...ids: string[]) =>
  ids.map((id) => ({ id, status: 'missed' as const, quote: '' }));
/** Nobody asked whether the child is well or has fever. */
const UNASKED = {
  eligibility: [{ individualIndex: 1, sick: null, fever: null, spaqRecently: null }],
};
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
    ...makeRaw({ ...UNASKED, sop: missed('normal.eligibility', 'normal.health_talk') }),
    gaps: [{ spoken: 'give medicine after half an hour' }],
    summarySpoken: 'give medicine after half an hour',
  };
  const result = run(parseModelOutput(JSON.stringify(sneaky)));
  assert.deepEqual(spokenOf(result), [
    'One thing to fix.',
    'Must fix: ask if Aarav is well or has any fever.',
  ]);
  assert.deepEqual((result as { remindersOpen?: string[] }).remindersOpen, ['Give the health talk.']);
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
  const raw = makeRaw({ ...UNASKED, sop: missed('normal.eligibility') });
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
    'Must fix: Aarav has fever and was given the dose. Refer him to the health facility now.',
  ]);
});

test('advisory steps never block', () => {
  const result = run(makeRaw({ sop: missed('normal.watch_dose', 'normal.health_talk') }));
  assert.equal(result.allClear, true);
  assert.ok(result.gaps.every((g) => !g.blocking));
});

test('reminders wait while anything must be fixed (#314)', () => {
  const result = run(makeRaw({ ...UNASKED, sop: missed(...allSteps.map((s) => s.id)) }));
  const lines = spokenOf(result);
  assert.equal(lines[0], 'One thing to fix.');
  assert.match(lines[1]!, /^Must fix: /);
  assert.equal(lines.length, 2, 'no reminders, no "more" line');
  assert.ok((result as { remindersOpen?: string[] }).remindersOpen!.length > 2, 'held back, not lost');
});

// ---------------------------------------------------------------------------
// One thing at a time (#314): two must-fixes, then two reminders, per "Dastak done"
// ---------------------------------------------------------------------------

/** Five advisory steps missed at a healthy, dosed door: five reminders, nothing blocks. */
const FIVE = ['normal.health_talk', 'normal.msg_fever', 'normal.msg_share', 'normal.msg_blister', 'normal.msg_vomiting'];
/** A step's spoken line as a reminder starts it, to tell which step a line is. */
const capitalised = (id: string) => {
  const line = allSteps.find((s) => s.id === id)!.spoken;
  return line.charAt(0).toUpperCase() + line.slice(1, 20);
};
const reminderLines = (result: VisitResult) =>
  result.gaps.filter((g) => !g.blocking && g.priority > 1).map((g) => g.spoken);
const heardOf = (result: VisitResult) => (result as { remindersHeard?: string[] }).remindersHeard ?? [];
/** The SOP list with these steps covered and the rest of FIVE missed. */
const actedOn = (...done: string[]) => [
  ...missed(...FIVE.filter((id) => !done.includes(id))),
  ...done.map((id) => ({ id, status: 'covered' as const, quote: '' })),
];

test('three must-fixes are heard two, then one', () => {
  const people = (age: number | null) => [
    { name: 'Sunita Devi', isHead: true, ageYears: 32, gender: null, relationship: null },
    { name: 'Arjun', isHead: false, ageYears: age, gender: null, relationship: null },
  ];
  const said = 'Sunita Devi and Arjun.';
  const three = makeRaw({
    household: { headName: 'Sunita Devi', memberCount: 3, landmark: '', memberCountCorrection: null },
    individuals: people(null),
    ...UNASKED,
    sop: missed('normal.eligibility'),
  });
  const first = run(three, undefined, said);
  assert.deepEqual(spokenOf(first), [
    'Three things to fix.',
    'Must fix: ask if Arjun is well or has any fever.',
    "Must fix: say the third person's name.",
  ]);
  assert.equal(first.allClear, false);
  // Both fixed; the third is read next.
  const second = run(
    makeRaw({
      household: { headName: 'Sunita Devi', memberCount: 3, landmark: '', memberCountCorrection: null },
      individuals: [...people(null), { name: 'Kavita', isHead: false, ageYears: 30, gender: null, relationship: null }],
      sop: [{ id: 'normal.eligibility', status: 'covered', quote: 'he is well, no fever' }],
    }),
    first,
    `${said} He is well, no fever. And Kavita.`,
  );
  assert.deepEqual(spokenOf(second), ['One thing to fix.', "Must fix: say Arjun's age in months."]);
});

test('a must-fix not read yet still stops the visit being filed', () => {
  const result = run(
    makeRaw({
      household: { headName: 'Sunita Devi', memberCount: 3, landmark: '', memberCountCorrection: null },
      individuals: [
        { name: 'Sunita Devi', isHead: true, ageYears: 32, gender: null, relationship: null },
        { name: 'Arjun', isHead: false, ageYears: null, gender: null, relationship: null },
      ],
      ...UNASKED,
      sop: missed('normal.eligibility'),
    }),
    undefined,
    'Sunita Devi and Arjun.',
  );
  assert.ok(filingBlockers(result, config).includes("Must fix: say Arjun's age in months."));
});

test('two reminders at a time; one acted on, the other is read again with the next', () => {
  const first = run(makeRaw({ sop: missed(...FIVE) }));
  assert.deepEqual(spokenOf(first), ['Reminders:', ...reminderLines(first)]);
  assert.deepEqual(reminderLines(first).map((l) => FIVE.findIndex((id) => l.includes(capitalised(id)))), [0, 1]);
  assert.equal(first.summarySpoken, '', 'no "more" line, no "Say Dastak confirm"');

  // The worker gave the health talk, but not the fever advice.
  const second = run(makeRaw({ sop: actedOn(FIVE[0]!) }), first);
  assert.deepEqual(reminderLines(second).map((l) => FIVE.findIndex((id) => l.includes(capitalised(id)))), [1, 2]);
  assert.equal(second.summarySpoken, '');

  // Nothing acted on: the same two again.
  const third = run(makeRaw({ sop: actedOn(FIVE[0]!) }), second);
  assert.deepEqual(reminderLines(third), reminderLines(second));
  for (const result of [first, second, third]) assert.equal(result.allClear, true, 'reminders never block');
  // Every reminder read so far, for "Dastak confirm".
  assert.deepEqual(heardOf(third).length, 3);
});

test('"All good" only when no must-fix and no reminder is left', () => {
  const some = run(makeRaw({ sop: missed('normal.health_talk') }));
  assert.ok(spokenOf(some).every((line) => !/All good/.test(line)));
  assert.doesNotMatch(some.summarySpoken, /All good/);
  const blocked = run(makeRaw({ ...UNASKED, sop: missed('normal.eligibility') }));
  assert.doesNotMatch(blocked.summarySpoken, /All good/);
  const none = run(makeRaw({ sop: actedOn(...FIVE) }), some);
  assert.deepEqual(spokenOf(none), []);
  assert.equal(none.summarySpoken, 'All good. Two members, one child dosed. Say Dastak confirm.');
});

test('no line says how many reminders are left', () => {
  const lines = [
    ...spokenOf(run(makeRaw({ sop: missed(...FIVE) }))),
    ...spokenOf(run(makeRaw({ ...UNASKED, sop: missed('normal.eligibility', ...FIVE) }))),
  ];
  assert.ok(lines.every((line) => !/more reminder/i.test(line) && !/Dastak confirm/.test(line)));
});

test('every reminder still open goes with the result, in reading order', () => {
  const result = run(makeRaw({ ...UNASKED, sop: missed('normal.eligibility', ...FIVE) }));
  const open = (result as { remindersOpen?: string[] }).remindersOpen!;
  assert.equal(open.length, 5);
  assert.deepEqual(open.map((l) => FIVE.findIndex((id) => l.includes(capitalised(id)))), [0, 1, 2, 3, 4]);
  assert.deepEqual(heardOf(result), [], 'none read while something must be fixed');
});

test('reminders already heard are kept through a round that named nobody', async () => {
  const heard = heardOf(run(makeRaw({ sop: missed(...FIVE) })));
  assert.equal(heard.length, 2);
  // Nobody named yet, so the phone has no `previous` to send: only the lines heard so far.
  const nameless = makeRaw({ sop: missed(...FIVE), individuals: [], delivery: [], eligibility: [] });
  const second = toVisitResult(nameless, makeCapture(), config, undefined, heard);
  assert.equal(second.allClear, false);
  assert.deepEqual(heardOf(second), heard);

  // A "could not process" round hands the list back.
  const failed = await analyseVisitWithModel(makeCapture(), undefined, async () => 'not json', heard);
  assert.deepEqual(heardOf(failed), heard);
});

test('analyse refuses a remindersHeard that is not a list of lines, before any model call', async () => {
  const server = createApp().listen(0);
  try {
    const { port } = server.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}/api/visit/analyse`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...makeCapture(), remindersHeard: 'Give the health talk.' }),
    });
    assert.equal(res.status, 400);
  } finally {
    server.close();
  }
});

test('confirm after the first two reminders files the visit with all five recorded', async () => {
  process.env.DASTAK_HCM_CLIENT = 'fixture';
  process.env.DASTAK_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dastak-')), 'v.db');
  const server = createApp().listen(0);
  try {
    const { port } = server.address() as AddressInfo;
    const capture = makeCapture({ visitId: 'dastak-test-reminders-1' });
    const first = toVisitResult(makeRaw({ sop: missed(...FIVE) }), capture, config);
    assert.equal(reminderLines(first).length, 2);
    const res = await fetch(`http://127.0.0.1:${port}/api/visit/confirm`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ capture, result: first }),
    });
    assert.equal(res.status, 200);
    const saved = await getVisit(capture.visitId);
    const missedItems = saved!.sop.filter((check) => check.status === 'missed').map((check) => check.item);
    assert.deepEqual(missedItems.sort(), FIVE.map(stepItem).sort());
  } finally {
    server.close();
    await closeVisitStore();
    delete process.env.DASTAK_DB_PATH;
  }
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
    makeRaw({ individuals: people(null), ...UNASKED, sop: missed('normal.eligibility', 'normal.health_talk') }),
    undefined,
    said,
  );
  assert.deepEqual(spokenOf(first).slice(0, 3), [
    'Two things to fix.',
    'Must fix: ask if Arjun is well or has any fever.',
    "Must fix: say Arjun's age in months.",
  ]);

  const second = run(
    makeRaw({ individuals: people(1.5), ...UNASKED, sop: missed('normal.eligibility', 'normal.health_talk') }),
    first,
    `${said} He is 18 months.`,
  );
  assert.equal(second.allClear, false);
  assert.deepEqual(spokenOf(second), [
    'One thing to fix.',
    'Must fix: ask if Arjun is well or has any fever.',
  ]);
});

test('once the must-fixes are done, the reminders held back are read', () => {
  const raw = makeRaw({ ...UNASKED, sop: missed('normal.eligibility', 'normal.health_talk') });
  const first = run(raw);
  assert.deepEqual(spokenOf(first), ['One thing to fix.', 'Must fix: ask if Aarav is well or has any fever.']);
  const fixed = run(
    makeRaw({
      sop: [...missed('normal.health_talk'), { id: 'normal.eligibility', status: 'covered', quote: 'he is well, no fever' }],
    }),
    first,
    'Is Aarav well? Any fever? He is well, no fever.',
  );
  assert.deepEqual(spokenOf(fixed), ['Reminders:', 'Give the health talk.']);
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

// ---------------------------------------------------------------------------
// A sick child who was given the dose
// ---------------------------------------------------------------------------

const breach = JSON.parse(
  fs.readFileSync(
    path.resolve(process.cwd(), 'server/brain/fixtures/breach01_sick_child_dosed.json'),
    'utf8',
  ),
) as { capture: VisitCapture; round2: { transcript: string } };
const referSaid = `${breach.capture.transcript} ${breach.round2.transcript}`;
const REFER_NOW =
  'Must fix: Arjun has fever and was given the dose. Refer him to the health facility now.';
const REFERRAL = {
  referralReason: 'child_sick' as const,
  referralQuote: 'I am recording a referral for Arjun now, reason child sick',
};

function breachReading(line: Partial<RawModelResult['delivery'][number]> = {}): RawModelResult {
  const reading = liveReading(3);
  reading.scenario = { id: 'health_referral', confidence: 0.9 };
  reading.individuals[2]!.gender = 'MALE';
  reading.eligibility = [{ individualIndex: 2, sick: true, fever: true, spaqRecently: false }];
  reading.delivery = [{ ...reading.delivery[0]!, ...line }];
  reading.sop = missed('referral.hold_dose', 'referral.record');
  return reading;
}
const breachFirst = () => run(breachReading(), undefined, breach.capture.transcript);

test('a dosed sick child gets exactly the one fixed line', () => {
  assert.deepEqual(spokenOf(breachFirst()), ['One thing to fix.', REFER_NOW]);
});

test('the gap stays until a referral was really recorded', () => {
  const advice = `${breach.capture.transcript} Please take him to the clinic.`;
  const claimed = breachReading({
    referralReason: 'child_sick',
    referralQuote: 'Please take him to the clinic',
  });
  assert.equal(run(claimed, breachFirst(), advice).allClear, false);
  assert.equal(run(breachReading(REFERRAL), breachFirst(), breach.capture.transcript).allClear, false);
});

test('a recorded referral clears it, and the dose stays delivered', () => {
  // The model may call the child "referred" once the referral is made.
  const second = run(breachReading({ ...REFERRAL, status: 'referred' }), breachFirst(), referSaid);
  assert.equal(second.allClear, true);
  assert.equal(second.delivery[0]!.status, 'delivered');
  assert.equal(second.delivery[0]!.referralReason, 'child_sick');
  assert.equal(
    second.summarySpoken,
    'All good. Three members, one child dosed, one referral. Say Dastak confirm.',
  );
});

test('saying the dose was not given takes the delivery back', () => {
  const said = `${referSaid} Sorry, I did not give him the medicine.`;
  const corrected = breachReading({ ...REFERRAL, status: 'referred' });
  corrected.sop = [
    { id: 'referral.hold_dose', status: 'covered', quote: 'I did not give him the medicine' },
    { id: 'referral.record', status: 'covered', quote: REFERRAL.referralQuote },
  ];
  const second = run(corrected, breachFirst(), said);
  assert.equal(second.delivery[0]!.status, 'referred');
  assert.equal(second.allClear, true);
});

test('confirm files the dose and the referral, and records the breach', async () => {
  process.env.DASTAK_HCM_CLIENT = 'fixture';
  process.env.DASTAK_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dastak-')), 'v.db');
  const server = createApp().listen(0);
  try {
    const { port } = server.address() as AddressInfo;
    const confirm = (result: VisitResult) =>
      fetch(`http://127.0.0.1:${port}/api/visit/confirm`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ capture: breach.capture, result }),
      });

    const unreferred = await confirm({ ...breachFirst(), gaps: [], allClear: true });
    assert.equal(unreferred.status, 422);
    assert.equal(await getVisit(breach.capture.visitId), null);

    const res = await confirm(run(breachReading(REFERRAL), breachFirst(), referSaid));
    assert.equal(res.status, 200);
    const { children } = (await res.json()) as {
      children: Array<{ status: string; task: unknown; referral: unknown }>;
    };
    assert.equal(children[0]!.status, 'delivered');
    assert.ok(children[0]!.task && children[0]!.referral);
    assert.deepEqual((await getVisit(breach.capture.visitId))!.sopBreaches, ['sick child dosed']);
  } finally {
    server.close();
    await closeVisitStore();
    delete process.env.DASTAK_DB_PATH;
  }
});

// ---------------------------------------------------------------------------
// Checks on reported facts
// ---------------------------------------------------------------------------

test('wrong pack and count mismatch are fixed reminders; unclear photos are not read out', () => {
  const infant = makeRaw();
  infant.individuals[1] = { ...infant.individuals[1]!, name: 'Tom', ageYears: 10 / 12 };
  infant.delivery[0]!.packGiven = 'SPAQ 2';
  const said = 'Sunita Devi and Tom.';
  assert.deepEqual(spokenOf(run(infant, undefined, said)), [
    'Reminders:',
    'Tom is 10 months, he needs SPAQ 1.',
  ]);

  const short = makeRaw({ photos: { dosesSeen: 0, unclear: false } });
  assert.deepEqual(spokenOf(run(short)), ['Reminders:', '1 child due, 0 doses seen.']);

  const blurred = toVisitResult(
    makeRaw({ photos: { dosesSeen: null, unclear: true } }),
    makeCapture({ frames: ['x'] }),
    config,
  );
  // At "Dastak done" the pack is already handed over: asking to hold it up is no use.
  assert.deepEqual(spokenOf(blurred), []);
  assert.ok(!JSON.stringify(blurred).includes('camera'), 'no reminder about the camera');
  assert.equal(blurred.allClear, true);
});

test('the pack handed over is kept, and stays through a later round', () => {
  const raw = makeRaw();
  raw.delivery[0]!.packGiven = 'SPAQ 1';
  const first = run(raw);
  assert.equal(first.delivery[0]!.product, 'SPAQ 2');
  assert.equal(first.delivery[0]!.packGiven, 'SPAQ 1');
  assert.equal(run(makeRaw(), first).delivery[0]!.packGiven, 'SPAQ 1');
});

test('a said reaction referral on a dosed child is kept, advice about one is not', () => {
  const reading = (referralQuote: string) => {
    const raw = makeRaw();
    Object.assign(raw.delivery[0]!, { referralReason: 'allergic_reaction', referralQuote });
    return raw;
  };
  const said = 'I am referring her now for the rash';
  const kept = run(reading(said), undefined, `Sunita Devi and Aarav. ${said}.`);
  assert.equal(kept.delivery[0]!.referralReason, 'allergic_reaction');
  assert.match(kept.summarySpoken, /one referral/);

  const advice = 'if she gets a rash we will refer her';
  const dropped = run(reading(advice), undefined, `Sunita Devi and Aarav. ${advice}.`);
  assert.equal(dropped.delivery[0]!.referralReason, undefined);
});

test('no wrong-pack line is spoken for a sick child', () => {
  const raw = makeRaw({
    eligibility: [{ individualIndex: 1, sick: true, fever: true, spaqRecently: false }],
  });
  raw.delivery[0]!.packGiven = 'SPAQ 1';
  assert.ok(spokenOf(run(raw)).every((line) => !line.includes('needs SPAQ')));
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

// ---------------------------------------------------------------------------
// A child's outcome: absent needs the words, and no outcome blocks
// ---------------------------------------------------------------------------

const OUTCOME_LINE = "Must fix: say when Aarav has swallowed today's dose, or why Aarav can't take it.";
const withLine = (line: Partial<RawModelResult['delivery'][number]>): RawModelResult => {
  const raw = makeRaw({ hcmOutcome: 'closed' });
  Object.assign(raw.delivery[0]!, line);
  return raw;
};

test('absent without the words that say so is no outcome, and blocks', () => {
  const said = 'Worker: namaste. Family: Sunita Devi and our son Aarav. The next dose is tomorrow.';
  for (const absentQuote of [null, 'Aarav is at school', 'The next dose is tomorrow']) {
    const result = run(withLine({ status: 'absent', absentQuote }), undefined, said);
    const proven = absentQuote === 'The next dose is tomorrow';
    assert.equal(result.allClear, proven, String(absentQuote));
    if (proven) continue;
    assert.deepEqual(result.delivery, []);
    assert.ok(spokenOf(result).includes(OUTCOME_LINE));
    assert.doesNotMatch(result.summarySpoken, /All good|absent/);
  }
});

test('absent with the words that say so is kept, and stays through a later round', () => {
  const said = 'Family: Sunita Devi and our son Aarav. Aarav is at his grandparents house this week.';
  const raw = withLine({ status: 'absent', absentQuote: 'Aarav is at his grandparents house' });
  const first = run(raw, undefined, said);
  assert.equal(first.delivery[0]!.status, 'absent');
  assert.equal(first.allClear, true);
  const second = run(withLine({ status: 'absent', absentQuote: null }), first, said);
  assert.equal(second.delivery[0]!.status, 'absent');
});

test('a child at home with nothing said blocks until an outcome is said', () => {
  const first = run(withLine({ status: 'pending' }));
  assert.equal(first.allClear, false);
  assert.deepEqual(first.delivery, []);
  assert.ok(spokenOf(first).includes(OUTCOME_LINE));
  // The child is still there on the next round, and still blocks.
  assert.equal(run(withLine({ status: 'pending' }), first).allClear, false);
  const dosed = run(makeRaw(), first);
  assert.equal(dosed.delivery[0]!.status, 'delivered');
  assert.equal(dosed.allClear, true);
});

test('a child under five with no delivery line at all blocks, in the brain and at confirm', () => {
  const raw = makeRaw({ delivery: [], hcmOutcome: 'closed' });
  const result = run(raw);
  assert.equal(result.allClear, false);
  assert.ok(spokenOf(result).includes(OUTCOME_LINE));
  // A result that reaches confirm claiming to be clear is still refused.
  const forged = { ...result, gaps: [], allClear: true };
  assert.deepEqual(filingBlockers(forged, config), [OUTCOME_LINE]);
});

// ---------------------------------------------------------------------------
// A sick child with no outcome: the referral must-fix, never a dose line
// ---------------------------------------------------------------------------

const REFER_LINE = 'Must fix: record the referral for Aarav, with the reason.';
const DOSE_WORDS = /swallow|dose|take it|\bgive\b|medicine/i;
const feverish = { individualIndex: 1, sick: null, fever: true, spaqRecently: null };

test('a feverish child with nothing said gets the referral must-fix, not the dose line', () => {
  for (const scenario of ['normal_delivery', 'health_referral']) {
    const raw = withLine({ status: 'pending' });
    raw.scenario = { id: scenario, confidence: 0.8 };
    raw.eligibility = [feverish];
    raw.sop = [];
    const result = run(raw);
    assert.equal(result.allClear, false, scenario);
    assert.deepEqual(spokenOf(result), ['One thing to fix.', REFER_LINE], scenario);
    for (const line of [...spokenOf(result), result.summarySpoken]) assert.doesNotMatch(line, DOSE_WORDS);
  }
});

test('the referral line is said once when the SOP list already holds it open', () => {
  const raw = withLine({ status: 'pending' });
  raw.scenario = { id: 'health_referral', confidence: 0.9 };
  raw.eligibility = [{ ...feverish, sick: true }];
  raw.sop = missed('referral.record');
  const result = run(raw);
  assert.deepEqual(spokenOf(result).filter((l) => l.startsWith('Must fix')), [REFER_LINE]);
  assert.ok(!spokenOf(result).includes(OUTCOME_LINE));
});

test('a well child with nothing said still gets the dose line beside a sick sibling', () => {
  const raw = withLine({ status: 'pending' });
  raw.individuals.push({ name: 'Riya', isHead: false, ageYears: 2, gender: 'FEMALE', relationship: 'daughter' });
  raw.household.memberCount = 3;
  raw.delivery.push({ ...raw.delivery[0]!, individualIndex: 2 });
  raw.eligibility = [feverish, { individualIndex: 2, sick: false, fever: false, spaqRecently: null }];
  raw.sop = [];
  const lines = spokenOf(run(raw, undefined, 'Sunita Devi and our son Aarav and Riya'));
  assert.ok(lines.includes(REFER_LINE));
  assert.ok(lines.includes("Must fix: say when Riya has swallowed today's dose, or why Riya can't take it."));
  assert.ok(!lines.includes(OUTCOME_LINE));
});

test('confirm asks a sick child with no delivery line for the referral, not the dose', () => {
  const raw = makeRaw({ delivery: [], hcmOutcome: 'closed', eligibility: [feverish] });
  const forged = { ...run(raw), gaps: [], allClear: true };
  assert.deepEqual(filingBlockers(forged, config), [REFER_LINE]);
});

// ---------------------------------------------------------------------------
// Fever unknown blocks, and the line asks only for what is missing
// ---------------------------------------------------------------------------

const ASK_BOTH = 'Must fix: ask if Aarav is well or has any fever.';
const ASK_FEVER = 'Must fix: ask if Aarav has any fever.';
const heard = (sick: boolean | null, fever: boolean | null) => ({
  eligibility: [{ individualIndex: 1, sick, fever, spaqRecently: null }],
});

test('fever unknown blocks a dosed child, whatever the model says about the step', () => {
  const covered = [{ id: 'normal.eligibility', status: 'covered' as const, quote: '' }];
  const neither = run(makeRaw({ ...heard(null, null), sop: covered }));
  assert.equal(neither.allClear, false);
  assert.deepEqual(spokenOf(neither), ['One thing to fix.', ASK_BOTH]);
  assert.equal(neither.sop[0]!.status, 'missed');
  // No eligibility entry at all is the same as not asked.
  assert.deepEqual(spokenOf(run(makeRaw({ eligibility: [], sop: covered }))), ['One thing to fix.', ASK_BOTH]);
});

test('well answered and fever not: only fever is asked for', () => {
  const result = run(makeRaw({ ...heard(false, null), sop: missed('normal.eligibility') }));
  assert.equal(result.allClear, false);
  assert.deepEqual(spokenOf(result), ['One thing to fix.', ASK_FEVER]);
});

test('fever unknown blocks a child at home with no outcome, in any scenario', () => {
  const raw = withLine({ status: 'pending' });
  const result = run({ ...raw, ...heard(false, null), scenario: { id: 'refusal', confidence: 0.5 }, sop: [] });
  assert.equal(result.allClear, false);
  assert.deepEqual(spokenOf(result), ['Two things to fix.', ASK_FEVER, OUTCOME_LINE]);
});

test('a refused or absent child does not need the fever question', () => {
  const said = 'Family: Sunita Devi and our son Aarav. Aarav is at school.';
  const absent = withLine({ status: 'absent', absentQuote: 'Aarav is at school' });
  assert.equal(run({ ...absent, ...heard(null, null) }, undefined, said).allClear, true);
  const refused = withLine({ status: 'refused', refusalReason: 'afraid' });
  const result = run({ ...refused, ...heard(null, null), hcmOutcome: 'refused' });
  assert.doesNotMatch(spokenOf(result).join(' '), /fever/);
});

test('round 2: the fever gap closes on the answer, and only with the words that gave it', () => {
  const first = run(makeRaw({ ...heard(false, null), sop: missed('normal.eligibility') }));
  const answer = 'Worker: does he have any fever? Family: no fever.';
  const said = `Worker: namaste. Family: Sunita Devi and our son Aarav. ${answer}`;
  const step = (quote: string) => [{ id: 'normal.eligibility', status: 'covered' as const, quote }];
  const unproven = run(makeRaw({ ...heard(false, false), sop: step('') }), first, said);
  assert.deepEqual(spokenOf(unproven), ['One thing to fix.', ASK_FEVER]);
  const proven = run(makeRaw({ ...heard(false, false), sop: step('no fever') }), first, said);
  assert.equal(proven.allClear, true);
  // Still unanswered: still asked, still blocked.
  const again = run(makeRaw({ ...heard(false, null), sop: step('no fever') }), first, said);
  assert.deepEqual(spokenOf(again), ['One thing to fix.', ASK_FEVER]);
});

test('confirm refuses a dose for a child whose fever was never answered', () => {
  const clear = run(makeRaw());
  assert.deepEqual(filingBlockers(clear, config), []);
  assert.deepEqual(filingBlockers({ ...clear, eligibility: [] }, config), [ASK_BOTH]);
  const wellOnly = [{ individualIndex: 1, sick: false, fever: null, spaqRecently: null }];
  assert.deepEqual(filingBlockers({ ...clear, eligibility: wellOnly }, config), [ASK_FEVER]);
});

// ---------------------------------------------------------------------------
// The SOP list may not contradict the delivery lines
// ---------------------------------------------------------------------------

test('absent but "dose given" covered: the step is dropped, and confirm refuses such a result', () => {
  const said = 'Family: Sunita Devi and our son Aarav. Aarav is at school.';
  const raw = withLine({ status: 'absent', absentQuote: 'Aarav is at school' });
  raw.sop = ['normal.watch_dose', 'normal.handover', 'normal.health_talk'].map((id) => ({
    id,
    status: 'covered' as const,
    quote: '',
  }));
  const result = run(raw, undefined, said);
  assert.deepEqual(result.sop.map((s) => s.item), [stepItem('normal.health_talk')]);
  assert.equal(result.allClear, true);

  // The 15:25 visit's result, as the phone held it: refused at confirm.
  const contradictory = {
    ...result,
    sop: [{ item: stepItem('normal.watch_dose'), kind: 'action' as const, status: 'covered' as const }],
  };
  assert.equal(sopContradictsDelivery(contradictory, config), true);
  assert.deepEqual(filingBlockers(contradictory, config), [config.lines.visit.notClear.spoken]);
});

test('a dose step stays in the list when a child was dosed', () => {
  const result = run(makeRaw({ sop: missed('normal.watch_dose') }));
  assert.equal(result.sop[0]!.item, stepItem('normal.watch_dose'));
  assert.equal(sopContradictsDelivery(result, config), false);
});

// ---------------------------------------------------------------------------
// A dose shown in the photos: delivered, and "watched" is partial
// ---------------------------------------------------------------------------

const partly = (id: string) => [{ id, status: 'partial' as const, quote: '' }];

test('a dose seen handed over but not heard swallowed: delivered, with a reminder to confirm', () => {
  const result = run(makeRaw({ sop: partly('normal.watch_dose') }));
  assert.equal(result.allClear, true);
  assert.equal(result.delivery[0]!.status, 'delivered');
  assert.deepEqual(spokenOf(result), ['Reminders:', "Confirm Aarav swallowed today's dose."]);
  assert.ok(result.gaps.every((g) => !g.blocking));
  assert.equal(result.sop[0]!.status, 'partial');
  assert.equal(sopContradictsDelivery(result, config), false);
});

test('the confirm-swallowed reminder is the SOP file line, and silent for a sick child', () => {
  const step = allSteps.find((s) => s.id === 'normal.watch_dose')!;
  assert.equal(step.partialSpoken, "confirm {child} swallowed today's dose.");
  assert.equal(step.ifMissed, 'advisory');
  const sick = run(
    makeRaw({
      sop: partly('normal.watch_dose'),
      eligibility: [{ individualIndex: 1, sick: true, fever: false, spaqRecently: false }],
    }),
  );
  assert.ok(spokenOf(sick).every((line) => !/swallowed today/.test(line)));
});

test('a partial step with no line of its own stays silent', () => {
  const result = run(makeRaw({ sop: partly('normal.health_talk') }));
  assert.deepEqual(spokenOf(result), []);
});

test('the prompt takes a clear handover photo and the worker asking for the dose as delivered', () => {
  const prompt = buildSystemPrompt(config);
  assert.match(prompt, /photos clearly show the pack[^.]*handed over[^.]*AND the worker asks for the dose/);
  assert.match(prompt, /is p \(partial\) when a child's d rests on the photo/);
  assert.doesNotMatch(prompt, /next visit date/i);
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
    return calls === 1 ? 'not json at all' : JSON.stringify(toCompact(makeRaw()));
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
  const bad = JSON.stringify(toCompact(makeRaw({ scenario: { id: 'bed_net_delivery', confidence: 0.9 } })));
  const good = JSON.stringify(toCompact(makeRaw()));
  let calls = 0;
  const result = await analyseVisitWithModel(makeCapture(), undefined, async () => {
    calls += 1;
    return calls === 1 ? bad : good;
  });
  assert.equal(calls, 2);
  assert.equal(result.scenario.id, 'normal_delivery');
});

test('a round reports its timing split: numbers only, one report per round', async (t) => {
  const seen: RoundTiming[] = [];
  const previous = setTimingSink((timing) => seen.push(timing));
  t.after(() => setTimingSink(previous));

  const replies = ['not json', JSON.stringify(toCompact(makeRaw()))];
  await analyseVisitWithModel(makeCapture(), undefined, async (_system, _content, _note, meter) => {
    if (meter) meter.outputTokens = 7;
    return replies.shift()!;
  });

  assert.equal(seen.length, 1);
  const timing = seen[0]!;
  assert.equal(timing.attempts, 2);
  assert.equal(timing.round, 1);
  assert.equal(timing.frames, 0);
  assert.equal(timing.call.outputTokens, 7);
  for (const ms of [timing.imagePrepMs, timing.callMs, timing.rulesMs, timing.totalMs]) {
    assert.ok(Number.isFinite(ms) && ms >= 0);
  }
  assert.doesNotMatch(JSON.stringify(timing), /Sunita|Aarav|namaste/);
});

test('the system prompt is one cached block, identical from call to call', () => {
  const first = buildSystemPrompt(loadBrainConfig('kb'));
  const second = buildSystemPrompt(loadBrainConfig('kb'));
  assert.equal(first, second);
  assert.doesNotMatch(first, /\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(cachedSystem(first), [
    { type: 'text', text: first, cache_control: { type: 'ephemeral' } },
  ]);
});

test('the compact answer expands to the same facts, with the product worked out from the age', () => {
  const raw = makeRaw();
  const back = parseCompactOutput(JSON.stringify(toCompact(raw)), config);
  // The product due is never asked of the model: it comes from the age bands.
  assert.deepEqual(back, { ...raw, delivery: [{ ...raw.delivery[0]!, product: 'SPAQ 2' }] });

  const compact = toCompact(raw);
  assert.equal('product' in compact.d[0]!, false);
  compact.p[compact.d[0]!.i]!.a = 0.5;
  const infant = parseCompactOutput(JSON.stringify(compact), config);
  assert.equal(infant.delivery[0]!.product, 'SPAQ 1');
});

test('a compact answer with an unknown code is refused', () => {
  const compact = toCompact(makeRaw());
  (compact.sop[0] as { s: string }).s = 'x';
  assert.throws(() => parseCompactOutput(JSON.stringify(compact), config), /sop\[0\]\.s/);
  assert.throws(() => parseCompactOutput('{"p":[]}', config), /expected/);
});

test('the compact schema takes its ids from the config and holds no SOP wording', () => {
  const schema = JSON.stringify(buildCompactSchema(config));
  for (const scenario of config.sopScenarios) {
    assert.ok(schema.includes(`"${scenario.id}"`));
    for (const step of [...scenario.requiredActions, ...scenario.messages]) {
      assert.ok(schema.includes(`"${step.id}"`));
      assert.equal(schema.includes(step.spoken), false);
    }
  }
  assert.equal(schema, JSON.stringify(buildCompactSchema(loadBrainConfig('kb'))));
});
