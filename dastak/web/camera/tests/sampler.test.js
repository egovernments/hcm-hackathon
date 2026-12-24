import assert from 'node:assert/strict';
import { test } from 'node:test';

import { FrameBuffer, pickEvenly } from '../sampler.js';

const visit = (length) => {
  const buffer = new FrameBuffer();
  for (let i = 0; i < length; i++) buffer.add(i);
  return buffer;
};
const sample = (length) => pickEvenly(visit(length).all(), 15);

test('any visit of 10 frames or more gives 10 to 15, including first and last', () => {
  // 5000 frames at 1.5 s is a visit of just over two hours.
  for (let length = 10; length <= 5000; length++) {
    const picked = sample(length);
    assert.ok(picked.length >= 10 && picked.length <= 15, `${length}: got ${picked.length}`);
    assert.equal(picked[0], 0, `${length}: first frame`);
    assert.equal(picked.at(-1), length - 1, `${length}: last frame`);
  }
});

test('picks are in order and spread over the whole visit', () => {
  for (let length = 15; length <= 5000; length++) {
    const picked = sample(length);
    const gaps = picked.slice(1).map((frame, i) => frame - picked[i]);
    assert.ok(gaps.every((gap) => gap > 0), `${length}: out of order`);
    // No hole much wider than an even split would leave.
    assert.ok(Math.max(...gaps) <= Math.ceil((length / 14) * 1.6), `${length}: gap ${Math.max(...gaps)}`);
  }
});

test('a visit too short for 10 frames keeps every one, without duplicates', () => {
  for (let length = 0; length < 10; length++) {
    assert.deepEqual(sample(length), Array.from({ length }, (_, i) => i));
  }
});

test('the buffer stays bounded however long the visit runs', () => {
  const buffer = visit(100_000);
  assert.ok(buffer.all().length <= 61);
  assert.equal(buffer.size, 100_000);
});
