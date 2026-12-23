import assert from 'node:assert/strict';
import { test } from 'node:test';

import { distanceMetres } from './geo';

const near = (actual: number, expected: number, within: number) =>
  assert.ok(Math.abs(actual - expected) <= within, `${actual} is not within ${within} of ${expected}`);

test('one degree of latitude, or of longitude at the equator, is about 111.2 km', () => {
  near(distanceMetres(0, 0, 1, 0), 111_202, 1);
  near(distanceMetres(0, 0, 0, 1), 111_202, 1);
  // A degree of longitude shrinks with the cosine of the latitude.
  near(distanceMetres(60, 0, 60, 1), 55_600, 5);
});

test('is the same in both directions and measures a few metres at a door', () => {
  const there = distanceMetres(12.9352, 77.6245, 12.93524, 77.6245);
  near(there, 4.4, 0.2);
  assert.equal(there, distanceMetres(12.93524, 77.6245, 12.9352, 77.6245));
});

test('the same point is zero, never NaN from rounding past 1', () => {
  for (const [lat, lng] of [[12.9352, 77.6245], [26.8467, 80.9462], [-33.9, 151.2], [89.999, 0]] as const) {
    near(distanceMetres(lat, lng, lat, lng), 0, 0.2);
  }
});
