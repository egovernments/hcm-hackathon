import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ChildEligibility, SopCheck } from '../../contracts';
import { checklistFields, loadChecklistPlan, type ChecklistPlan } from './checklist';

const plan = loadChecklistPlan();

/** One child (index 1), with eligibility answers and, optionally, extra fields another session may add. */
const visit = (eligibility: Partial<ChildEligibility> & Record<string, unknown>, sop: SopCheck[] = []) => ({
  eligibility: [{ individualIndex: 1, sick: null, fever: null, spaqRecently: null, ...eligibility } as ChildEligibility],
  sop,
});
const step = (item: string, status: SopCheck['status'] = 'covered'): SopCheck => ({ item, kind: 'action', status });

test('the eligibility answers are saved under the campaign question codes as YES or NO', () => {
  assert.deepEqual(checklistFields(plan, visit({ sick: false, fever: true, spaqRecently: false }), 1, false), {
    ec1: 'NO',
    ec2: 'YES',
    ec3: 'YES', // not given SPAQ recently: this is its first time
  });
  assert.deepEqual(checklistFields(plan, visit({ sick: true, fever: false, spaqRecently: true }), 1, false), {
    ec1: 'YES',
    ec2: 'NO',
    ec3: 'NO',
  });
});

test('a null or unknown answer is left out, never saved as NO', () => {
  assert.deepEqual(checklistFields(plan, visit({}), 1, false), {});
  assert.deepEqual(checklistFields(plan, visit({ sick: false }), 1, false), { ec1: 'NO' });
  // An answer of the wrong type is unknown, not false.
  assert.deepEqual(checklistFields(plan, visit({ fever: 'no' as unknown as boolean }), 1, false), {});
  // A child with no eligibility entry at all.
  assert.deepEqual(checklistFields(plan, { eligibility: [], sop: [] }, 1, false), {});
});

test('Q5 is saved from spOrCtx28d once it exists, and left out while it is null or absent', () => {
  assert.equal(checklistFields(plan, visit({ sick: false }), 1, false).ec5, undefined);
  assert.equal(checklistFields(plan, visit({ sick: false, spOrCtx28d: null }), 1, false).ec5, undefined);
  assert.equal(checklistFields(plan, visit({ sick: false, spOrCtx28d: true }), 1, false).ec5, 'YES');
  assert.equal(checklistFields(plan, visit({ sick: false, spOrCtx28d: false }), 1, false).ec5, 'NO');
});

test('Q4 is never saved: Dastak has no side-effect answer to give', () => {
  const out = checklistFields(plan, visit({ spaqRecently: true, sideEffect: false }), 1, false);
  assert.equal(out.ec3, 'NO');
  assert.equal(out.ec4, undefined);
});

test('a gated question (Q4) is saved only when Q3 was saved as NO', () => {
  // The same rule with a source for Q4, as it would be once one exists.
  const withQ4: ChecklistPlan = {
    ...plan,
    checklists: plan.checklists.map((c) => ({
      ...c,
      questions: c.questions.map((q) => (q.code === 'ec4' ? { ...q, save: { from: 'sideEffect' } } : q)),
    })),
  };
  assert.equal(checklistFields(withQ4, visit({ spaqRecently: true, sideEffect: false }), 1, false).ec4, 'NO');
  assert.equal(checklistFields(withQ4, visit({ spaqRecently: false, sideEffect: true }), 1, false).ec4, undefined, 'Q3 is YES');
  assert.equal(checklistFields(withQ4, visit({ spaqRecently: null, sideEffect: true }), 1, false).ec4, undefined, 'Q3 unknown');
});

test('the delivery checklist is saved for a dosed child only, and only for covered SOP steps', () => {
  const sop = [step('Give the health talk'), step('Hand over the tablets for days 2 and 3')];
  const dosed = checklistFields(plan, visit({ sick: false }, sop), 1, true);
  assert.deepEqual(dosed, { ec1: 'NO', ACTION1: 'true', ACTION3: 'true' });
  assert.ok(!('ACTION2' in dosed), 'Dastak cannot see the child card');

  assert.deepEqual(checklistFields(plan, visit({ sick: false }, sop), 1, false), { ec1: 'NO' }, 'not dosed');
  const notCovered = [step('Give the health talk', 'partial'), step('Hand over the tablets for days 2 and 3', 'missed')];
  assert.deepEqual(checklistFields(plan, visit({}, notCovered), 1, true), {});
});

test('every question code saved is one the check page knows', () => {
  const codes = new Set(plan.checklists.flatMap((c) => c.questions.map((q) => q.code)));
  const out = checklistFields(
    plan,
    visit({ sick: true, fever: true, spaqRecently: true, spOrCtx28d: true }, [step('Give the health talk'), step('Hand over the tablets for days 2 and 3')]),
    1,
    true,
  );
  assert.ok(Object.keys(out).every((k) => codes.has(k)), Object.keys(out).join(', '));
});

test("the head-away visit's health talk counts for ACTION3 too", () => {
  const sop = [step('Give the health talk and ask the adult to pass it on')];
  assert.deepEqual(checklistFields(plan, visit({}, sop), 1, true), { ACTION3: 'true' });
});
