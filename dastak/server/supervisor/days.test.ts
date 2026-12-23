import assert from 'node:assert/strict';
import { test } from 'node:test';

import { campaignDays, cycleDays, isDay } from './days';

test('every day of the cycle is numbered from one, across a month end', () => {
  assert.deepEqual(campaignDays({ startDate: '2026-02-27', endDate: '2026-03-01' }), [
    { day: 1, date: '2026-02-27' },
    { day: 2, date: '2026-02-28' },
    { day: 3, date: '2026-03-01' },
  ]);
  assert.deepEqual(campaignDays(undefined), []);
});

test('a cycle that is backwards, too long or not dates is refused', () => {
  assert.throws(() => campaignDays({ startDate: '2026-12-27', endDate: '2026-12-22' }));
  assert.throws(() => campaignDays({ startDate: '2026-01-01', endDate: '2026-12-31' }));
  assert.throws(() => campaignDays({ startDate: '22 Dec', endDate: '2026-12-27' }));
  assert.equal(isDay('2026-02-30'), false);
});

test('the sandbox tenant runs six days, 22 to 27 Dec 2026', () => {
  const days = cycleDays();
  assert.equal(days.length, 6);
  assert.equal(days[0]!.date, '2026-12-22');
  assert.equal(days[5]!.date, '2026-12-27');
});
