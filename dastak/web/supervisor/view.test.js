import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  buildingStyle,
  liveSummary,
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

test('the revisit text is one line per door, ready to paste', () => {
  assert.equal(revisitText('2026-12-23', []), 'Revisit list for 2026-12-23: nothing to revisit.');
  assert.equal(revisitText('2026-12-23', ['a', 'b']), 'Revisit list for 2026-12-23:\n- a\n- b');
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
