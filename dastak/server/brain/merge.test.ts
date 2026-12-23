import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { VisitResult } from '../../contracts';
import { loadBrainConfig, type SopStep } from './config';
import { feverNeeded, feverUnknown, mergeWithPrevious, normWords, openSteps, quoted, stepSupplied } from './merge';
import type { RawDeliveryLine, RawIndividual, RawModelResult } from './schema';

const config = loadBrainConfig('kb');

const person = (name: string, ageYears: number | null = null, isHead = false): RawIndividual => ({
  name,
  isHead,
  ageYears,
  gender: null,
  relationship: null,
});
const dose = (individualIndex: number, over: Partial<RawDeliveryLine> = {}): RawDeliveryLine => ({
  individualIndex,
  product: 'SPAQ 2',
  status: 'delivered',
  referralReason: null,
  refusalReason: null,
  recipientName: null,
  referralQuote: null,
  packGiven: null,
  absentQuote: null,
  ...over,
});
const raw = (over: Partial<RawModelResult> = {}): RawModelResult => ({
  household: { headName: '', memberCount: 0, landmark: '', memberCountCorrection: null },
  individuals: [],
  scenario: { id: 'normal_delivery', confidence: 1 },
  sop: [],
  delivery: [],
  eligibility: [],
  photos: { dosesSeen: null, unclear: false },
  hcmOutcome: 'delivered',
  ...over,
});
const previous = (over: Partial<VisitResult> = {}): VisitResult => ({
  household: { headName: 'Sunita', memberCount: 2, landmark: '', boundaryCode: '', lat: 0, lng: 0 },
  individuals: [
    { name: 'Sunita', isHead: true, age: 30 },
    { name: 'Aarav', isHead: false, age: 3 },
  ],
  scenario: { id: 'normal_delivery', confidence: 1 },
  sop: [],
  delivery: [{ individualIndex: 1, product: 'SPAQ 2', status: 'delivered' }],
  eligibility: [{ individualIndex: 1, sick: false, fever: false, spaqRecently: false }],
  gaps: [],
  hcmOutcome: 'delivered',
  allClear: true,
  summarySpoken: '',
  ...over,
});

test('a quote counts only when its whole words were said', () => {
  assert.equal(normWords('He is 1.5, FINE.'), 'he is 1.5 fine');
  assert.equal(quoted('Family: he is fine.', 'He is fine'), true);
  assert.equal(quoted('Family: he is fine.', 'is fin'), false);
  assert.equal(quoted('Family: he is fine.', 'he'), false);
});

test('a name the transcript does not contain is blanked', () => {
  const merged = mergeWithPrevious(
    raw({
      household: { headName: 'Ramesh', memberCount: 2, landmark: '', memberCountCorrection: null },
      individuals: [person('Sunita'), person('Ramesh')],
    }),
    undefined,
    'This is Sunita.',
    config,
  );
  assert.deepEqual(merged.individuals.map((p) => p.name), ['Sunita', '']);
  assert.equal(merged.household.headName, '');
});

test('a later reading cannot drop a person, their dose or their fever', () => {
  const merged = mergeWithPrevious(
    raw({ household: { headName: '', memberCount: 1, landmark: '', memberCountCorrection: null }, individuals: [person('Sunita')] }),
    previous({ eligibility: [{ individualIndex: 1, sick: false, fever: true, spaqRecently: null }] }),
    'This is Sunita.',
    config,
  );
  assert.deepEqual(merged.individuals.map((p) => [p.name, p.ageYears]), [['Sunita', 30], ['Aarav', 3]]);
  assert.equal(merged.household.memberCount, 2);
  assert.equal(merged.household.headName, 'Sunita');
  assert.deepEqual(merged.delivery.map((d) => [d.individualIndex, d.status]), [[1, 'delivered']]);
  assert.equal(merged.eligibility[0]!.fever, true);
});

test('a spoken correction lowers the count but never removes a named person', () => {
  const merged = mergeWithPrevious(
    raw({
      household: {
        headName: 'Sunita',
        memberCount: 4,
        landmark: '',
        memberCountCorrection: { count: 2, quote: 'only two people live here' },
      },
      individuals: [person('Sunita'), person(''), person('Aarav'), person('')],
      delivery: [dose(2)],
    }),
    undefined,
    'Sunita and Aarav. Sorry, only two people live here.',
    config,
  );
  assert.deepEqual(merged.individuals.map((p) => p.name), ['Sunita', 'Aarav']);
  assert.equal(merged.household.memberCount, 2);
  assert.equal(merged.delivery[0]!.individualIndex, 1);
});

test('absent stands only on words that say the child is away', () => {
  const read = (transcript: string) =>
    mergeWithPrevious(
      raw({ individuals: [person('Aarav')], delivery: [dose(0, { status: 'absent', absentQuote: 'at school' })] }),
      undefined,
      transcript,
      config,
    ).delivery[0]!.status;
  assert.equal(read('Aarav is at school.'), 'absent');
  assert.equal(read('Aarav is here.'), 'pending');
});

test('open steps are the blocking ones the previous round did not cover', () => {
  const steps = config.sopScenarios.flatMap((s) => [...s.requiredActions, ...s.messages]);
  const blocking = steps.find((s) => s.ifMissed === 'blocking')!;
  const advisory = steps.find((s) => s.ifMissed === 'advisory')!;
  const sop = [blocking, advisory].map((s) => ({ item: s.item, kind: 'action' as const, status: 'missed' as const }));
  const open = openSteps(previous({ sop }), config);
  assert.ok(open.some((s) => s.id === blocking.id));
  assert.ok(open.every((s) => s.ifMissed === 'blocking'));
  assert.deepEqual(openSteps(undefined, config), []);
});

test('fever is needed for children at home, and unknown until answered', () => {
  const reading = raw({
    delivery: [dose(0), dose(1, { status: 'refused' }), dose(2, { status: 'pending' })],
    eligibility: [{ individualIndex: 0, sick: false, fever: false, spaqRecently: null }],
  });
  assert.deepEqual(feverNeeded(reading, [0, 1, 2]), [0, 2]);
  assert.deepEqual(feverUnknown(reading, [0, 1, 2]), [2]);
});

test('an open step closes only on a quoted report that supplies what it asked for', () => {
  const step: SopStep = { id: 'x', item: 'X', ifMissed: 'blocking', spoken: 'x', draft: true, needs: 'refusalReason' };
  const reading = (refusalReason: string | null) =>
    raw({ sop: [{ id: 'x', status: 'covered', quote: 'why not' }], delivery: [dose(0, { status: 'refused', refusalReason })] });
  assert.equal(stepSupplied(step, reading('busy'), 'Worker: why not?'), true);
  assert.equal(stepSupplied(step, reading(null), 'Worker: why not?'), false);
  assert.equal(stepSupplied(step, reading('busy'), 'Worker: hello.'), false);
});
