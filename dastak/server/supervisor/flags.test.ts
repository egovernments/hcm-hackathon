import assert from 'node:assert/strict';
import { test } from 'node:test';

import { loadSupervisorConfig, type SupervisorConfig } from './config';
import { flaggedVisits, flagsFor } from './flags';
import { evidence, skip } from './fixtures.test-helpers';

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
  assert.equal(flags[0]!.words, 'Visit took 1.5 min, under the 2 min minimum');
  assert.equal(flags[1]!.words, 'GPS accuracy was 50 m, worse than 30 m');
  assert.deepEqual(codes(evidence({ minutes: 2 })), []);
  assert.deepEqual(codes(evidence({ minutes: null })), []);
});

test('no caregiver voice, only when it could be told', () => {
  assert.deepEqual(codes(evidence({ caregiverVoice: 'not_heard' })), ['no_caregiver_voice']);
  assert.deepEqual(codes(evidence({ caregiverVoice: 'unknown' })), []);
});

test('delivered with no pack seen, refusal with no reason, sick child dosed', () => {
  const child = evidence().children[0]!;
  const v = evidence({
    children: [
      { ...child, index: 1, packSeen: false },
      { ...child, index: 2, status: 'refused', refusalReasonGiven: false },
      { ...child, index: 3, sick: true },
    ],
    breaches: ['sick child dosed'],
  });
  const flags = flagsFor(v, [], config);
  assert.deepEqual(
    flags.map((f) => f.words),
    [
      'Sick child #4 was dosed',
      'Child #2 marked delivered, but no pack was seen',
      'Child #3 refused, with no reason recorded',
    ],
  );
  assert.equal(flags[0]!.severity, 'critical');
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
  assert.deepEqual(flags.map((f) => f.words), ['Doorway photo matches visit aaaaaaaa at 10:30: same photo or same door']);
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
  assert.deepEqual(flags.map((f) => f.words), ['Within 6 m of visit aaaaaaaa at 10:30']);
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
