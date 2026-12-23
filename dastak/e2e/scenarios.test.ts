import assert from 'node:assert/strict';
import test from 'node:test';
import { loadSopRules } from './evaluate.ts';
import { areas, metres } from './play.ts';
import { JOBS, MAX_VISITS } from './scenarios.ts';

const visits = JOBS.flatMap((j) => j.visits);

test('a full run stays within the visit cap', () => {
  assert.ok(visits.length <= MAX_VISITS, `${visits.length} visits`);
});

test('visit ids are unique', () => {
  assert.equal(new Set(visits.map((v) => v.id)).size, visits.length);
});

test('every SOP rule in smc.json is checked by some visit', () => {
  const checked = new Set(visits.flatMap((v) => [...(v.expect.sopMissed ?? []), ...(v.expect.sopCovered ?? [])]));
  const missing = loadSopRules().filter((r) => !checked.has(r.id)).map((r) => r.id);
  assert.deepEqual(missing, []);
});

test('every rule id a visit names exists in smc.json', () => {
  const ids = new Set(loadSopRules().map((r) => r.id));
  for (const v of visits) for (const id of [...(v.expect.sopMissed ?? []), ...(v.expect.sopCovered ?? [])]) assert.ok(ids.has(id), `${v.id}: ${id}`);
});

test('D4 runs after D1 on the same phone, at the same point', () => {
  const job = JOBS.find((j) => j.visits.some((v) => v.id === 'D1'))!;
  assert.deepEqual(job.visits.map((v) => v.id), ['D1', 'D4']);
  assert.equal(job.visits[1]!.samePointAs, 'D1');
});

test('nobody speaks the wake word inside a line, only as a command', () => {
  for (const v of visits) {
    for (const step of v.steps) {
      for (const key of ['w', 'm', 'f'] as const) {
        if (key in step) assert.doesNotMatch((step as Record<string, string>)[key]!, /dastak/i, `${v.id}`);
      }
    }
  }
});

test('the three GPS areas are at least 300 m apart and about 2 km from the office', () => {
  for (const run of [0, 5, 11]) {
    const [a, b, c] = areas(run);
    assert.ok(metres(a!, b!) >= 300 && metres(b!, c!) >= 300 && metres(a!, c!) >= 300);
    assert.ok(metres(a!, { lat: 12.9372, lng: 77.622 }) > 1500);
  }
});
