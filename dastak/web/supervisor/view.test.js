import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  badgeText,
  buildingStyle,
  childText,
  choiceLabel,
  dayLabel,
  dayOptions,
  dayQuery,
  doorLabel,
  doorStyle,
  fanOffsets,
  groupDoors,
  groupLabel,
  liveSummary,
  mapSummary,
  missedTooltip,
  pointBounds,
  revisitCount,
  revisitText,
  ruleEffect,
  shownDoors,
  STATUS_COLOURS,
  telHref,
  workerLabel,
} from './view.js';

const door = (status, over = {}) => ({
  visitId: 'v',
  shortId: 'v',
  kind: 'visit',
  workerId: 'w',
  time: '10:00',
  status,
  flags: [],
  passed: [],
  hcmHouseholdId: null,
  children: [],
  lat: 12.93,
  lng: 77.62,
  phone: null,
  ...over,
});

test('tel links keep only what can be dialled', () => {
  assert.equal(telHref('+91 00000 00000'), 'tel:+910000000000');
  assert.equal(telHref(''), null);
  assert.equal(telHref(null), null);
  assert.equal(telHref('javascript:alert(1)'), null);
});

test('worker, live summary, badge and child words', () => {
  assert.equal(workerLabel('w-12'), 'Worker w-12');
  assert.equal(workerLabel(''), 'Worker not recorded');
  assert.equal(liveSummary([]), 'No flagged visits today.');
  assert.equal(liveSummary([door('flagged')]), '1 flagged visit');
  assert.equal(liveSummary([door('critical'), door('flagged')]), '2 flagged visits, 1 critical');
  assert.deepEqual(['critical', 'flagged', 'clean'].map(badgeText), ['Critical', 'Check', 'Passed']);
  assert.equal(childText({ number: 1, of: 1, age: '12-59 months', status: 'delivered' }), 'Child 1 of 1 (12-59 months): dosed');
  assert.equal(childText({ number: 2, of: 2, age: 'age not recorded', status: 'not_due' }), 'Child 2 of 2 (age not recorded): no dose due');
});

const revisit = {
  items: [
    {
      title: '11:30 · Visit v-short-',
      place: '12.90000, 77.61910',
      points: [{ words: 'The visit took 1 min.', later: 'Revisit.' }],
    },
    { title: '10:35 · Skip s-1', place: null, points: [{ words: 'Closed.', later: 'Tomorrow.' }] },
  ],
  missed: {
    words: 'No door within 30 m.',
    later: 'Check it.',
    buildings: [{ id: 'way/1', place: '12.93700, 77.61920' }],
    more: 3,
  },
};

test('the revisit text gives each door what happened and what to do if not sorted today', () => {
  assert.equal(
    revisitText('Day 2 · 23 Dec', { items: [], missed: { words: 'w', later: 'l', buildings: [], more: 0 } }),
    'Revisit list for Day 2 · 23 Dec: nothing to revisit.',
  );
  assert.equal(
    revisitText('Day 2 · 23 Dec', revisit),
    [
      'Revisit list for Day 2 · 23 Dec:',
      '',
      '1. 11:30 · Visit v-short- · 12.90000, 77.61910',
      '   What happened: The visit took 1 min.',
      '   If not sorted today: Revisit.',
      '',
      '2. 10:35 · Skip s-1',
      '   What happened: Closed.',
      '   If not sorted today: Tomorrow.',
      '',
      'Possibly missed buildings near the route, nearest first:',
      '   What happened: No door within 30 m.',
      '   If not sorted today: Check it.',
      '   - Building way/1 · 12.93700, 77.61920',
      '   …and 3 more: see the map.',
    ].join('\n'),
  );
  assert.equal(revisitCount(revisit), '2 doors and 4 buildings to go back to.');
});

test('a missed building says what, why and what to do', () => {
  assert.equal(
    missedTooltip({ words: 'No door within 30 m.', why: 'People may live here.', later: 'Check it.' }),
    'Possibly missed. No door within 30 m. People may live here. If not sorted today: Check it.',
  );
});

test('the map headline counts the doors placed and exactly the buildings shaded', () => {
  const answer = {
    day: '2026-12-23',
    doors: [door('clean'), door('critical', { lat: null, lng: null })],
    map: { missedBuildings: 7, radiusM: 30, routeWithinM: 60 },
  };
  assert.equal(
    mapSummary(answer, 'Day 2 · 23 Dec'),
    '1 door on Day 2 · 23 Dec · 7 possibly missed buildings (no door within 30 m, but one within 60 m)',
  );
});

test('the map fits the located doors, and has nothing to fit with none', () => {
  assert.equal(pointBounds([]), null);
  assert.equal(pointBounds([door('clean', { lat: null, lng: null })]), null);
  assert.deepEqual(
    pointBounds([
      door('clean', { lat: 12.93, lng: 77.62 }),
      door('clean', { lat: 12.94, lng: 77.61 }),
      door('clean', { lat: null, lng: null }),
    ]),
    [
      [12.93, 77.61],
      [12.94, 77.62],
    ],
  );
});

test('doors: red critical, orange flagged, green clean; a skip has a dashed ring', () => {
  assert.equal(doorStyle(door('critical')).fillColor, STATUS_COLOURS.critical);
  assert.equal(doorStyle(door('flagged')).fillColor, '#ea580c');
  assert.equal(doorStyle(door('clean')).fillColor, '#15803d');
  assert.equal(doorStyle(door('clean')).dashArray, undefined);
  assert.equal(doorStyle(door('clean', { kind: 'skip' })).dashArray, '3 3');
  assert.equal(doorLabel(door('clean', { kind: 'skip', shortId: 's-1' })), '10:00 Skip s-1, passed. Tap for its card.');
  assert.equal(buildingStyle(true).dashArray, '4 3');
  assert.equal(buildingStyle(false).dashArray, undefined);
});

test('the day row is Live, then each cycle day with its date', () => {
  const days = [{ day: 1, date: '2026-12-22' }, { day: 2, date: '2026-12-23' }];
  assert.equal(dayLabel(days[1]), 'Day 2 · 23 Dec');
  assert.deepEqual(dayOptions(days).map((o) => o.label), ['Live', 'Day 1 · 22 Dec', 'Day 2 · 23 Dec']);
  assert.equal(dayQuery('live'), '');
  assert.equal(dayQuery('2026-12-23'), '?date=2026-12-23');
});

test('legend filters hide their colour and the headline says so', () => {
  const cards = [door('critical'), door('flagged'), door('clean')];
  const shown = { critical: true, flagged: false, clean: true };
  assert.deepEqual(shownDoors(cards, shown).map((c) => c.status), ['critical', 'clean']);
  assert.equal(liveSummary([cards[0]], 'on Day 2 · 23 Dec', 1), '1 flagged visit, 1 critical (1 hidden by filters)');
  assert.equal(liveSummary([], 'today', 2), 'No cards shown (2 hidden by filters).');
  assert.equal(liveSummary([], 'on Day 2 · 23 Dec'), 'No flagged visits on Day 2 · 23 Dec.');
});

// 0.00001 degrees of latitude is about 1.1 m.
const at = (status, metresNorth, visitId) => door(status, { visitId, lat: 12.93 + metresNorth / 111_320 });

test('doors within a few metres share one dot, coloured by the worst', () => {
  const groups = groupDoors([at('clean', 0, 'a'), at('critical', 3, 'b'), at('flagged', 5, 'c'), at('clean', 40, 'd')], 6);
  assert.deepEqual(groups.map((g) => [g.status, g.doors.map((d) => d.visitId)]), [
    ['critical', ['b', 'c', 'a']],
    ['clean', ['d']],
  ]);
  assert.equal(groups[0].lat, 12.93 + 3 / 111_320, 'the dot sits on the worst door');
  assert.equal(groupLabel(groups[0]), '3 doors here: 1 critical, 1 flagged, 1 passed. Tap to spread them out.');
});

test('a row of houses does not chain into one dot, and a door with no location is left out', () => {
  const row = [0, 5, 10, 15].map((m) => at('clean', m, `h${m}`));
  assert.deepEqual(groupDoors(row, 6).map((g) => g.doors.length), [2, 2]);
  assert.deepEqual(groupDoors([door('clean', { lat: null, lng: null })], 6), []);
});

test('fanned dots stay apart, however many there are', () => {
  for (const count of [2, 3, 8, 30]) {
    const spots = fanOffsets(count);
    assert.equal(spots.length, count);
    spots.forEach(([x, y], i) => {
      const [nx, ny] = spots[(i + 1) % count];
      assert.ok(Math.hypot(x - nx, y - ny) > 30, `${count} dots`);
      assert.ok(Math.hypot(x, y) >= 43.9);
    });
  }
});

test('headings name the picked filter, never the raw date', () => {
  const days = [{ day: 2, date: '2026-12-23' }, { day: 3, date: '2026-12-24' }];
  assert.equal(choiceLabel('live', '2026-12-24', days), 'Live · 24 Dec');
  assert.equal(choiceLabel('2026-12-23', '2026-12-23', days), 'Day 2 · 23 Dec');
  assert.equal(choiceLabel('live', '2027-01-02', days), 'Live · 2 Jan', 'after the cycle');
});

test('a rule says which colour it turns a visit', () => {
  assert.equal(ruleEffect({ severity: 'critical', enabled: true }), 'Critical (red)');
  assert.equal(ruleEffect({ severity: 'warning', enabled: true }), 'Flagged (orange)');
  assert.equal(ruleEffect({ severity: 'warning', enabled: false }), 'Switched off');
});

test('a card with no worker id shows the configured label as it is', () => {
  assert.equal(workerLabel('', 'Worker not set'), 'Worker not set');
  assert.equal(workerLabel('w-12', null), 'Worker w-12');
});
