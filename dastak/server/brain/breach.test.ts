import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ChildEligibility, DeliveryLine } from '../../contracts';
import { sickChildrenDosed } from './breach';

const line = (over: Partial<DeliveryLine> = {}): DeliveryLine => ({
  individualIndex: 1,
  product: 'SPAQ 2',
  status: 'delivered',
  ...over,
});
const heard = (over: Partial<ChildEligibility> = {}): ChildEligibility => ({
  individualIndex: 1,
  sick: false,
  fever: false,
  spaqRecently: false,
  ...over,
});

test('a dosed child with fever or sickness is a breach', () => {
  assert.deepEqual(sickChildrenDosed({ delivery: [line()], eligibility: [heard({ fever: true })] }), [
    { line: line(), fever: true, referred: false },
  ]);
  assert.deepEqual(sickChildrenDosed({ delivery: [line()], eligibility: [heard({ sick: true })] }), [
    { line: line(), fever: false, referred: false },
  ]);
});

test('only a child-sick referral marks the breach referred', () => {
  const eligibility = [heard({ sick: true })];
  const referred = (referralReason: DeliveryLine['referralReason']) =>
    sickChildrenDosed({ delivery: [line({ referralReason })], eligibility })[0]!.referred;
  assert.equal(referred('child_sick'), true);
  assert.equal(referred('allergic_reaction'), false);
});

test('no breach for a well child, an undosed child, or another child being sick', () => {
  const none = (delivery: DeliveryLine[], eligibility: ChildEligibility[]) =>
    assert.deepEqual(sickChildrenDosed({ delivery, eligibility }), []);
  none([line()], [heard()]);
  none([line({ status: 'referred' })], [heard({ fever: true })]);
  none([line()], [heard({ individualIndex: 2, fever: true })]);
  none([line()], undefined as never);
});
