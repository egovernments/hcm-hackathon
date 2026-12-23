import test from 'node:test';
import assert from 'node:assert/strict';
import { createCheck } from '../src/assistant/check.js';
import { beforeMarks, readMarks } from '../src/assistant/marks.js';

const ready = () => { const c = createCheck(); c.know({ total: 2, starts: '9 January 2027', ends: '20 January 2027', days: 12 }); return c; };
const bad = (s) => ready().unconfirmed(s).length > 0;

test('dates in any common form', () => {
  for (const s of ['From 9 January 2027 to 20 January 2027.', '9 to 20 January', 'January 9', '9th of January', '9-20 January 2027', '2027-01-09', '९ January 2027', '9 janvier'.replace('janvier', 'Jan'), 'It starts on the 9th.']) assert.equal(bad(s), false, s);
  for (const s of ['10 January 2027', '9 February 2027', 'January 21', '9 to 21 January', '2027-01-10']) assert.equal(bad(s), true, s);
});
test('a day read earlier does not confirm a count', () => {
  for (const s of ['There are 9 campaigns.', 'There are 20 polio campaigns.', 'nine districts', '5 districts', '9 free days']) assert.equal(bad(s), true, s);
  for (const s of ['2 campaigns', 'two campaigns', 'It lasts 12 days.', 'one campaign', '1. Open the calendar']) assert.equal(bad(s), false, s);
});
test('marks are taken out, also half written ones', () => {
  const links = new Map([['a', { text: 'A', url: 'https://a.example' }]]);
  const m = readMarks('Yes. **Two** run.\n[link: a]\n[link: b]\n[choices: One | Two]\n[missed]', links);
  assert.deepEqual([m.text, m.links.length, m.choices, m.missed, m.declined], ['Yes. Two run.', 1, ['One', 'Two'], true, false]);
  for (const s of ['Yes. [', 'Yes. [cho', 'Yes. [choices: Kan', 'Yes. [message]\nHello', 'Yes. [link: a]']) assert.equal(beforeMarks(s), 'Yes.', s);
});
test('months in French, Portuguese and Hindi are checked too', () => {
  for (const s of ['Du 9 au 20 janvier 2027.', 'De 9 a 20 de janeiro de 2027.', '9 से 20 जनवरी 2027', 'Le 9 janvier.', '2 campagnes', '2 campanhas']) assert.equal(bad(s), false, s);
  for (const s of ['Le 9 février 2027.', '9 de março', '9 फरवरी', '9 campagnes', '20 campanhas']) assert.equal(bad(s), true, s);
});
