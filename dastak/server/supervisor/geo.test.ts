import assert from 'node:assert/strict';
import { test } from 'node:test';

import { distanceM, distanceToRingM, ringCentre } from './geo';

const near = (actual: number, expected: number, within: number) =>
  assert.ok(Math.abs(actual - expected) <= within, `${actual} is not ${expected} ± ${within}`);

test('distance: a thousandth of a degree of latitude is about 111 m', () => {
  near(distanceM({ lat: 12.936, lng: 77.62 }, { lat: 12.937, lng: 77.62 }), 111.2, 0.5);
  assert.equal(distanceM({ lat: 12.936, lng: 77.62 }, { lat: 12.936, lng: 77.62 }), 0);
});

// A square about 22 m on a side.
const square = [
  [77.62, 12.936],
  [77.6202, 12.936],
  [77.6202, 12.9362],
  [77.62, 12.9362],
  [77.62, 12.936],
];

test('distance to a building is zero inside and to the nearest wall outside', () => {
  assert.equal(distanceToRingM({ lat: 12.9361, lng: 77.6201 }, square), 0);
  // 0.0001° of latitude south of the bottom wall: about 11 m.
  near(distanceToRingM({ lat: 12.9359, lng: 77.6201 }, square), 11.1, 0.3);
  assert.equal(distanceToRingM({ lat: 1, lng: 1 }, []), Infinity);
});

test('the centre of a closed ring ignores the repeated corner', () => {
  const centre = ringCentre(square);
  near(centre.lat, 12.9361, 1e-9);
  near(centre.lng, 77.6201, 1e-9);
});
