import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateTile, schedule, FACILITIES, WORLD } from './ground.js';
import { generate } from './play.js';

test('ground: the tile is deterministic, has compounds, households and people, and includes a health centre and a school', () => {
  const a = generateTile(11), b = generateTile(11);
  assert.deepEqual(a.households.map(h => h.id), b.households.map(h => h.id));
  assert.ok(a.compounds.length >= 120, `compounds ${a.compounds.length}`);
  assert.ok(a.households.length >= 200, `households ${a.households.length}`);
  assert.ok(a.people >= 900, `people ${a.people}`);
  const childShare = a.stats.children / a.stats.people;
  assert.ok(childShare > 0.2 && childShare < 0.4, `children share ${childShare}`);
  assert.ok(FACILITIES.some(f => f.kind === 'health') && FACILITIES.some(f => f.kind === 'school'));
});

test('ground: houses stay inside the world', () => {
  const t = generateTile(11);
  for (const h of t.households) {
    assert.ok(h.x > 0 && h.x < WORLD.w && h.y > 0 && h.y < WORLD.h, h.id);
  }
});

test('ground: doses only go to people who are eligible, inside an active campaign for village A', () => {
  const { campaigns } = generate(42);
  const t = generateTile(11);
  const s = schedule(t, campaigns, 'A', 7);
  const byId = Object.fromEntries(campaigns.map(c => [c.id, c]));
  const people = new Map(t.households.flatMap(h => h.members.map(m => [m.id, { ...m, hh: h.id }])));
  const seen = new Set();
  for (const e of s) {
    const c = byId[e.c], m = people.get(e.pid);
    assert.ok(c.villages.includes('A') && c.progs.includes(e.prog));
    assert.ok(e.day >= c.start && e.day <= c.end, `${e.c} day ${e.day}`);
    assert.ok(e.prog === 'bednets' || m.age < 5, `${e.pid} age ${m.age} got ${e.prog}`);
    const key = e.pid + e.prog;
    assert.ok(!seen.has(key), 'one dose per person per programme');
    seen.add(key);
  }
  assert.ok(s.length > 100, `doses ${s.length}`);
});
