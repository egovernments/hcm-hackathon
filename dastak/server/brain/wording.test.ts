import assert from 'node:assert/strict';
import { test } from 'node:test';

import { loadBrainConfig } from './config';
import {
  allGoodSummary,
  capitalise,
  fill,
  fixCountLine,
  joinNames,
  numberWord,
  ordinalWord,
  pronouns,
  safeName,
} from './wording';

const lines = loadBrainConfig('kb').lines;

test('numbers and ordinals as words, with a fallback past the tables', () => {
  assert.deepEqual([0, 7, 19, 20, 42, 99, 100, -1].map(numberWord), [
    'zero', 'seven', 'nineteen', 'twenty', 'forty two', 'ninety nine', '100', '-1',
  ]);
  assert.deepEqual([1, 12, 13].map(ordinalWord), ['first', 'twelfth', 'next']);
});

test('only something that looks like a Latin-script name is read aloud', () => {
  assert.equal(safeName('  Sunita   Devi '), 'Sunita Devi');
  assert.equal(safeName("D'Souza"), "D'Souza");
  for (const bad of ['', 'सुनीता', 'Aarav 2', 'give the dose', 'Fever', 'one two three four', 'A'.repeat(41)]) {
    assert.equal(safeName(bad), '', bad);
  }
});

test('names are joined, and one unsafe name hides them all', () => {
  assert.equal(joinNames(['Asha']), 'Asha');
  assert.equal(joinNames(['Asha', 'Ravi', 'Meena']), 'Asha, Ravi and Meena');
  assert.equal(joinNames(['Asha', 'give dose']), 'the child');
  assert.equal(joinNames([], 'them'), 'them');
});

test('pronouns, capitals and template fill', () => {
  assert.deepEqual(pronouns('MALE'), { he: 'he', them: 'him' });
  assert.deepEqual(pronouns('FEMALE'), { he: 'she', them: 'her' });
  assert.deepEqual(pronouns(null), { he: null, them: 'them' });
  assert.equal(capitalise('two members'), 'Two members');
  assert.equal(capitalise(''), '');
  assert.equal(fill('{a} and {b}', { a: 'x' }), 'x and {b}');
});

test('the all-good summary is built from the SOP file lines', () => {
  const s = lines.summary;
  assert.equal(
    allGoodSummary(lines, { members: 1, dosed: 0, refused: false, referred: 0, absent: 0 }),
    `${s.allGood.spoken} ${capitalise(s.memberOne.spoken)}, ${s.dosedNone.spoken}. ${s.confirm.spoken}`,
  );
  const many = allGoodSummary(lines, { members: 4, dosed: 2, refused: true, referred: 1, absent: 3 });
  const parts = [
    fill(s.membersMany.spoken, { count: 'four' }),
    fill(s.dosedMany.spoken, { count: 'two' }),
    s.refused.spoken,
    s.referredOne.spoken,
    fill(s.absentMany.spoken, { count: 'three' }),
  ];
  assert.equal(many, `${s.allGood.spoken} ${capitalise(parts.join(', '))}. ${s.confirm.spoken}`);
});

test('the fix count is singular or plural', () => {
  assert.equal(fixCountLine(lines, 1), lines.summary.fixOne.spoken);
  assert.equal(fixCountLine(lines, 3), capitalise(fill(lines.summary.fixMany.spoken, { count: 'three' })));
});
