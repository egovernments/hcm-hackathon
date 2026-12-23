import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  buildingStyle,
  liveSummary,
  missedTooltip,
  pointBounds,
  pointLabel,
  pointStyle,
  revisitText,
  targetLabel,
  targetStatus,
  targetText,
  telHref,
  workerLabel,
} from './view.js';

const item = (critical) => ({
  visitId: 'v',
  shortId: 'v',
  kind: 'visit',
  workerId: 'w',
  time: '10:00',
  critical,
  flags: [],
  phone: null,
});

test('target words', () => {
  assert.equal(targetLabel('childrenDosed'), 'Children dosed');
  assert.equal(targetLabel('unknown'), 'unknown');
  assert.equal(targetText({ key: 'visits', value: 1, min: 25, met: false }), 'at least 25');
  assert.equal(targetText({ key: 'skips', value: 1, max: 5, met: true }), 'at most 5');
  assert.equal(targetText({ key: 'skips', value: 1, min: 1, max: 5, met: true }), 'between 1 and 5');
  assert.equal(targetText({ key: 'skips', value: 1, met: null }), 'no target');
  assert.equal(targetStatus({ key: 'v', value: 1, met: true }), 'On target');
  assert.equal(targetStatus({ key: 'v', value: 1, met: false }), 'Off target');
  assert.equal(targetStatus({ key: 'v', value: 1, met: null }), '');
});

test('tel links keep only what can be dialled', () => {
  assert.equal(telHref('+91 00000 00000'), 'tel:+910000000000');
  assert.equal(telHref(''), null);
  assert.equal(telHref(null), null);
  assert.equal(telHref('javascript:alert(1)'), null);
});

test('worker and live summary words', () => {
  assert.equal(workerLabel('w-12'), 'Worker w-12');
  assert.equal(workerLabel(''), 'Worker not recorded');
  assert.equal(liveSummary([]), 'No flagged visits today.');
  assert.equal(liveSummary([item(false)]), '1 flagged visit');
  assert.equal(liveSummary([item(true), item(false)]), '2 flagged visits, 1 critical');
});

test('the revisit text gives each door what happened and what to do if not sorted today', () => {
  assert.equal(
    revisitText('2026-12-23', { items: [], missed: { words: 'w', later: 'l', buildings: [], more: 0 } }),
    'Revisit list for 2026-12-23: nothing to revisit.',
  );
  const list = {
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
  assert.equal(
    revisitText('2026-12-23', list),
    [
      'Revisit list for 2026-12-23:',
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
});

test('a missed building says what, why and what to do', () => {
  assert.equal(
    missedTooltip({ words: 'No door within 30 m.', why: 'People may live here.', later: 'Check it.' }),
    'Possibly missed. No door within 30 m. People may live here. If not sorted today: Check it.',
  );
});

test('the map fits the day\'s doors, and has nothing to fit with none', () => {
  const at = (lat, lng) => ({ shortId: 's', kind: 'visit', time: '10:00', lat, lng, flagged: false, critical: false });
  assert.equal(pointBounds([]), null);
  assert.deepEqual(pointBounds([at(12.93, 77.62), at(12.94, 77.61), at(12.935, 77.615)]), [
    [12.93, 77.61],
    [12.94, 77.62],
  ]);
});

test('map styles: flagged points stand out, missed buildings are dashed orange', () => {
  const point = { shortId: 's', kind: 'skip', time: '10:00', lat: 0, lng: 0, flagged: true, critical: true };
  assert.equal(pointStyle(point).color, '#b91c1c');
  assert.equal(pointStyle(point).fillColor, '#2563eb');
  assert.equal(pointStyle({ ...point, flagged: false, critical: false }).weight, 1.5);
  assert.equal(pointLabel(point), '10:00 Skip s (critical flag)');
  assert.equal(buildingStyle(true).dashArray, '4 3');
  assert.equal(buildingStyle(false).dashArray, undefined);
});
