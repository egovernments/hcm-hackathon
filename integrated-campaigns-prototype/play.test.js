import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generate, YEAR_DAYS, DISEASES, VILLAGES, dateOf } from './play.js';

test('play: at least 30 campaigns, 20 of them integrated across two or more diseases', () => {
  const { campaigns } = generate(42);
  assert.ok(campaigns.length >= 30, `campaigns: ${campaigns.length}`);
  const integrated = campaigns.filter(c => new Set(c.progs).size >= 2);
  assert.equal(integrated.length, 20);
  assert.ok(integrated.every(c => new Set(c.progs).size === c.progs.length && c.progs.every(p => DISEASES[p])));
});

test('play: every campaign sits inside the year and in known villages', () => {
  const { campaigns } = generate(42);
  const ids = VILLAGES.map(v => v.id);
  for (const c of campaigns) {
    assert.ok(c.start >= 0 && c.end < YEAR_DAYS, c.id);
    assert.ok(c.villages.length >= 1 && c.villages.every(v => ids.includes(v)), c.id);
  }
});

test('play: delivery events are sorted, inside their campaign, and add up to a positive dose count', () => {
  const { campaigns, events } = generate(42);
  for (let i = 1; i < events.length; i++) assert.ok(events[i - 1].day <= events[i].day);
  const byId = Object.fromEntries(campaigns.map(c => [c.id, c]));
  for (const e of events) {
    const c = byId[e.c];
    assert.ok(e.day >= c.start && e.day <= c.end);
    assert.ok(c.progs.includes(e.p) && c.villages.includes(e.v));
  }
  assert.ok(events.reduce((a, e) => a + e.doses, 0) > 0);
});

test('play: day 0 is 1 January 2027', () => {
  assert.equal(dateOf(0), '2027-01-01');
  assert.equal(dateOf(364), '2027-12-31');
});

test('play: several campaigns overlap, so more than one disease is running at once', () => {
  const { campaigns } = generate(42);
  let peak = 0;
  for (let d = 0; d < YEAR_DAYS; d++) {
    peak = Math.max(peak, campaigns.filter(c => d >= c.start && d <= c.end).length);
  }
  assert.ok(peak >= 3, `peak concurrency ${peak}`);
});
