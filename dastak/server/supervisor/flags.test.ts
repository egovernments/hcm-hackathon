import assert from 'node:assert/strict';
import { test } from 'node:test';

import { loadSupervisorConfig, type SupervisorConfig } from './config';
import { flaggedVisits, flagsFor } from './flags';
import { child, evidence, skip } from './fixtures.test-helpers';

const config = loadSupervisorConfig();
const codes = (v = evidence(), others = [v]) => flagsFor(v, others, config).map((f) => f.code);

test('a clean visit has no flags', () => {
  assert.deepEqual(codes(), []);
});

test('under two minutes is critical and comes first', () => {
  const flags = flagsFor(evidence({ minutes: 1.5, accuracyM: 50 }), [], config);
  assert.deepEqual(
    flags.map((f) => [f.code, f.severity]),
    [
      ['short_visit', 'critical'],
      ['poor_gps', 'warning'],
    ],
  );
  assert.equal(flags[0]!.words, 'The visit took 1.5 min; a full visit usually takes at least 2 min.');
  assert.equal(flags[1]!.words, 'The location was only accurate to 50 m.');
  assert.deepEqual(codes(evidence({ minutes: 2 })), []);
  assert.deepEqual(codes(evidence({ minutes: null })), []);
});

test('no caregiver voice, only when it could be told', () => {
  assert.deepEqual(codes(evidence({ caregiverVoice: 'not_heard' })), ['no_caregiver_voice']);
  assert.deepEqual(codes(evidence({ caregiverVoice: 'unknown' })), []);
});

test('every flag carries what happened, why, what to do now and if not sorted today', () => {
  for (const flag of flagsFor(evidence({ minutes: 1, accuracyM: 90, caregiverVoice: 'not_heard' }), [], config)) {
    for (const part of [flag.words, flag.why, flag.now, flag.later]) {
      assert.ok(part.trim(), `${flag.code} has an empty part`);
      assert.doesNotMatch(part, /\{\w+\}/, `${flag.code} left a placeholder unfilled`);
    }
  }
  const [short] = flagsFor(evidence({ minutes: 1 }), [], config);
  assert.equal(short!.why, 'The household may not have been registered or dosed properly.');
  assert.equal(short!.now, 'Call the worker: what happened at this door?');
  assert.equal(short!.later, 'Revisit and check the children were dosed; ask to see the empty blister packs.');
});

test('delivered with no pack seen, refusal with no reason, sick child dosed', () => {
  const v = evidence({
    children: [
      child({ index: 1, packSeen: false }),
      child({ index: 2, status: 'refused', refusalReasonGiven: false }),
      child({ index: 4, status: 'refused', refusalReasonGiven: false }),
      child({ index: 3, sick: true, ageBand: 'spaq_1', ageBandMonths: [3, 11], due: 'SPAQ 1', given: 'SPAQ 1' }),
    ],
    breaches: ['sick child dosed'],
  });
  const flags = flagsFor(v, [], config);
  assert.deepEqual(
    flags.map((f) => f.words),
    [
      'A child reported sick or with fever was given the medicine: child 3 of 4 (3-11 months).',
      'Child 1 of 4 (12-59 months) was recorded as dosed, but no pack was seen or mentioned.',
      // Once for the family, however many children refused.
      'The family refused but no reason was recorded.',
    ],
  );
  assert.equal(flags[0]!.severity, 'critical');
  assert.equal(flags[0]!.now, 'Call the worker now. Make sure the family was told to take the child to the health facility today.');
});

test('wrong pack: the product given is not the one for the age band', () => {
  const infant = { ageBand: 'spaq_1', ageBandMonths: [3, 11] as [number, number], due: 'SPAQ 1' };
  const flags = flagsFor(evidence({ children: [child({ index: 0, ...infant, given: 'SPAQ 2' })] }), [], config);
  assert.deepEqual(
    flags.map((f) => [f.code, f.severity, f.words]),
    [['wrong_pack', 'critical', 'Child 1 of 1 (3-11 months) was given SPAQ 2; SPAQ 1 is for that age.']],
  );
  assert.equal(flags[0]!.later, 'Revisit and check the child.');
  // Right pack, a pack that names no product, an unknown age, or no dose: no flag.
  assert.deepEqual(codes(evidence({ children: [child({ ...infant, given: 'SPAQ 1' })] })), []);
  assert.deepEqual(codes(evidence({ children: [child({ ...infant, given: null })] })), []);
  assert.deepEqual(codes(evidence({ children: [child({ ageBand: null, ageBandMonths: null, due: null })] })), []);
  assert.deepEqual(codes(evidence({ children: [child({ ...infant, given: 'SPAQ 2', status: 'refused', refusalReasonGiven: true })] })), []);
});

test('children are numbered among the children only, never by place in the household', () => {
  // Suresh (0), Lakshmi (1) and Arjun (2): Arjun is the only child.
  const [flag] = flagsFor(evidence({ children: [child({ index: 2, packSeen: false })] }), [], config);
  assert.equal(flag!.words, 'Child 1 of 1 (12-59 months) was recorded as dosed, but no pack was seen or mentioned.');
  const two = [child({ index: 4, packSeen: false }), child({ index: 2 })];
  assert.deepEqual(
    flagsFor(evidence({ children: two }), [], config).map((f) => f.words),
    ['Child 2 of 2 (12-59 months) was recorded as dosed, but no pack was seen or mentioned.'],
  );
});

test('no pack seen only when the brain had no evidence of the dose either', () => {
  const unnamed = [child({ packSeen: false, given: null })];
  const withSop = (sop: Array<{ id: string; status: 'covered' | 'partial' | 'missed' }>) =>
    codes(evidence({ children: unnamed, sop })).filter((code) => code === 'no_pack_seen');
  // The worker said the dose was given and watched.
  assert.deepEqual(withSop([{ id: 'normal.watch_dose', status: 'covered' }]), []);
  // A clear photo of the pack handed over, with the worker asking for the dose.
  assert.deepEqual(withSop([{ id: 'normal.watch_dose', status: 'partial' }]), []);
  // The worker said the tablets were handed over.
  assert.deepEqual(withSop([{ id: 'normal.handover', status: 'covered' }]), []);
  assert.deepEqual(withSop([{ id: 'away.watch_dose', status: 'covered' }]), []);
  // Neither said nor shown: flagged.
  assert.deepEqual(
    withSop([
      { id: 'normal.watch_dose', status: 'missed' },
      { id: 'normal.handover', status: 'missed' },
      { id: 'normal.health_talk', status: 'covered' },
    ]),
    ['no_pack_seen'],
  );
  assert.deepEqual(withSop([]), ['no_pack_seen']);
});

test('an unknown age says so rather than guessing', () => {
  const [flag] = flagsFor(evidence({ children: [child({ packSeen: false, ageBand: null, ageBandMonths: null })] }), [], config);
  assert.equal(flag!.words, 'Child 1 of 1 (age not recorded) was recorded as dosed, but no pack was seen or mentioned.');
});

test('key messages: only the three configured ones, only when a child was dosed', () => {
  const sop = [
    { id: 'normal.handover', status: 'missed' as const },
    { id: 'normal.msg_vomiting', status: 'missed' as const },
    { id: 'normal.msg_fever', status: 'covered' as const },
    { id: 'normal.msg_share', status: 'missed' as const },
    { id: 'normal.health_talk', status: 'missed' as const },
  ];
  const flags = flagsFor(evidence({ sop }), [], config);
  assert.deepEqual(
    flags.map((f) => [f.code, f.severity, f.words]),
    [
      [
        'key_message_missed',
        'warning',
        'The family was not told: the doses for days 2 and 3 are given at home; repeat the dose if the child vomits within 30 minutes.',
      ],
    ],
  );
  // Partly said is not missed; other missed SOP items are not flags.
  assert.deepEqual(codes(evidence({ sop: [{ id: 'normal.msg_fever', status: 'partial' }] })), []);
  assert.deepEqual(codes(evidence({ sop: [{ id: 'normal.msg_share', status: 'missed' }] })), []);
  // No child dosed: no dose message was due.
  assert.deepEqual(codes(evidence({ sop, children: [child({ status: 'absent' })] })), []);
});

test('a skip with no reason, and no duration rule for a skip', () => {
  assert.deepEqual(codes(skip({ skipReasonGiven: false })), ['skip_no_reason']);
  assert.deepEqual(codes(skip()), []);
});

test('the same doorway photo on another visit is flagged both ways', () => {
  const a = evidence({ visitId: 'aaaaaaaa-1', doorwayDhash: 'f0f0f0f0f0f0f0f0', lat: 12.9 });
  const b = evidence({
    visitId: 'bbbbbbbb-2',
    doorwayDhash: 'f0f0f0f0f0f0f0f1',
    startedAt: '2026-12-23T06:00:00.000Z',
  });
  const far = evidence({ visitId: 'c', doorwayDhash: '0f0f0f0f0f0f0f0f', lat: 13 });
  const flags = flagsFor(b, [a, b, far], config);
  assert.deepEqual(flags.map((f) => f.words), ["This door's photo looks the same as visit aaaaaaaa at 10:30."]);
  assert.deepEqual(codes(a, [a, b]), ['doorway_reused']);
  assert.deepEqual(codes(far, [a, b, far]), []);
  // A revisit is meant to be the same door.
  assert.deepEqual(codes(evidence({ ...b, revisit: true }), [a]), []);
  // Older than the look-back window.
  const old = { ...a, startedAt: '2026-12-01T05:00:00.000Z' };
  assert.deepEqual(codes(b, [old, b]), []);
});

test('two filed visits within 10 m are flagged; an unfiled one is not compared', () => {
  const a = evidence({ visitId: 'aaaaaaaa-1' });
  const b = evidence({ visitId: 'b', lat: 12.93645, startedAt: '2026-12-23T05:30:00.000Z' });
  const flags = flagsFor(b, [a, b], config);
  assert.deepEqual(flags.map((f) => f.words), ['Two houses recorded 6 m apart on the same day (visit aaaaaaaa at 10:30).']);
  assert.equal(flags[0]!.now, 'Nothing.');
  assert.deepEqual(codes(b, [{ ...a, stage: 'analysed' }]), []);
  assert.deepEqual(codes(evidence({ ...b, lat: 12.937 }), [a]), []);
  // A different day is a different round, not a duplicate door.
  assert.deepEqual(codes(b, [{ ...a, startedAt: '2026-12-20T05:00:00.000Z' }]), []);
});

test('an unfiled visit is never flagged', () => {
  assert.deepEqual(codes(evidence({ stage: 'analysed', minutes: 0.5 })), []);
});

test('a rule switched off in config is not applied', () => {
  const off = structuredClone(config) as SupervisorConfig;
  off.rules.short_visit.enabled = false;
  assert.deepEqual(flagsFor(evidence({ minutes: 1 }), [], off), []);
});

test('the flagged list holds flagged visits only, critical first, then newest', () => {
  const clean = evidence({ visitId: 'clean', lat: 1 });
  const warning = evidence({ visitId: 'warn', accuracyM: 90, lat: 2, startedAt: '2026-12-23T07:00:00.000Z' });
  const old = evidence({ visitId: 'old', minutes: 1, lat: 3 });
  const recent = evidence({ visitId: 'new', minutes: 1, lat: 4, startedAt: '2026-12-23T06:00:00.000Z' });
  const all = [clean, warning, old, recent];
  assert.deepEqual(
    flaggedVisits(all, all, config).map((v) => [v.evidence.visitId, v.critical]),
    [
      ['new', true],
      ['old', true],
      ['warn', false],
    ],
  );
});
