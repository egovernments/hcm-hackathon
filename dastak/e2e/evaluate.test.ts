import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluate, inOrder, loadSopRules, passed, spokenRule, type VisitRecord } from './evaluate.ts';
import type { Visit } from './scenarios.ts';

const rules = loadSopRules();
const rule = (id: string) => rules.find((r) => r.id === id)!;

function record(over: Partial<VisitRecord>): VisitRecord {
  return {
    id: 'X',
    title: 'test',
    job: 'X',
    worker: 1,
    gps: { lat: 0, lng: 0 },
    durationSeconds: 150,
    commands: [],
    said: [],
    exchanges: [],
    visitId: 'v1',
    hcm: null,
    supervisor: null,
    householdIds: {},
    hcmIndividuals: [],
    logUploads: [],
    notes: [],
    problems: [],
    ...over,
  };
}

const result = {
  individuals: [{ name: 'Arjun' }],
  delivery: [{ individualIndex: 0, status: 'delivered', packGiven: 'SPAQ 2' }],
  sop: [{ item: rule('normal.health_talk').item, status: 'missed' }],
  gaps: [{ spoken: 'Give the health talk.', blocking: false }],
  hcmOutcome: 'delivered',
  allClear: true,
  summarySpoken: 'All good.',
};

test('a spoken template matches its line with any name filled in', () => {
  assert.ok(spokenRule(rule('normal.eligibility'), 'Must fix: ask if Arjun is well or has any fever.'));
  assert.ok(spokenRule(rule('normal.health_talk'), 'Give the health talk.'));
  assert.ok(!spokenRule(rule('normal.health_talk'), 'Tell the family not to share the medicine.'));
});

test('patterns must come in order', () => {
  assert.equal(inOrder('a then b then c', ['a', 'c']).pass, true);
  assert.deepEqual(inOrder('c then a', ['a', 'c']), { pass: false, missing: 'c' });
});

test('an advisory SOP rule passes when sop[] reports it missed and a non-blocking gap names it', () => {
  const visit: Visit = { id: 'X', title: '', group: 'D', packs: [], steps: [], expect: { saved: 'visit', sopMissed: ['normal.health_talk'] } };
  const checks = evaluate(
    visit,
    record({ exchanges: [{ endpoint: 'analyse', at: 0, sent: {}, status: 200, body: result }, { endpoint: 'confirm', at: 1, sent: {}, status: 200, body: {} }] }),
    rules,
  );
  const sop = checks.filter((c) => c.name.startsWith('SOP'));
  assert.equal(sop.length, 2);
  assert.ok(sop.every((c) => c.pass), JSON.stringify(sop));
});

test('a revisit fails when the supervisor shows a different household', () => {
  const visit: Visit = { id: 'X', title: '', group: 'D', packs: [], steps: [], expect: { saved: 'visit', sameHouseholdAs: 'D1' } };
  const door = { visitId: 'v1', shortId: 'v1', kind: 'visit' as const, workerId: 'agent-e2e', status: 'clean', flags: [], children: [], lat: 1, lng: 1, hcmHouseholdId: 'H2' };
  const checks = evaluate(
    visit,
    record({
      householdIds: { D1: 'H1' },
      supervisor: { live: null, door, revisit: null },
      exchanges: [{ endpoint: 'confirm', at: 1, sent: {}, status: 200, body: {} }],
    }),
    rules,
  );
  assert.equal(checks.find((c) => c.name === 'same HCM household as D1')?.pass, false);
});

test('earlier speech in the next visit fails the idle check', () => {
  const visit: Visit = { id: 'X', title: '', group: 'Idle', packs: [], steps: [], expect: { saved: 'visit', excludes: ['bhavna', 'fever'] } };
  const checks = evaluate(
    visit,
    record({ exchanges: [{ endpoint: 'analyse', at: 0, sent: { transcript: 'Bhavna has a fever. I live alone.' }, status: 200, body: result }] }),
    rules,
  );
  const transcript = checks.find((c) => c.name === 'no earlier speech in transcript')!;
  assert.equal(transcript.pass, false);
  assert.match(transcript.detail ?? '', /bhavna, fever/);
});

test('top-two reminders are recorded, not failed, before batching is live', () => {
  const visit: Visit = {
    id: 'X',
    title: '',
    group: 'SOP',
    packs: [],
    steps: [],
    expect: { saved: 'none', sopMissed: ['normal.msg_share', 'normal.msg_blister', 'normal.msg_next_visit'], reminders: true },
  };
  const said = [{ at: 1, text: 'Reminders:' }, { at: 2, text: 'Tell the family not to share the medicine.' }];
  const checks = evaluate(visit, record({ visitId: null, said }), rules).filter((c) => c.name.startsWith('reminder'));
  assert.ok(checks.some((c) => c.name === 'reminder behaviour: top-two'));
  assert.ok(passed(checks), JSON.stringify(checks));
});

test("the SOP's own item wording is not counted as earlier speech", () => {
  const visit: Visit = { id: 'X', title: '', group: 'Idle', packs: [], steps: [], expect: { saved: 'visit', excludes: ['fever'] } };
  const body = { ...result, sop: [{ item: rule('normal.eligibility').item, status: 'covered' }] };
  const checks = evaluate(visit, record({ exchanges: [{ endpoint: 'analyse', at: 0, sent: { transcript: 'I live alone.' }, status: 200, body }] }), rules);
  assert.equal(checks.find((c) => c.name === 'no earlier speech in analyse result')?.pass, true);
});
