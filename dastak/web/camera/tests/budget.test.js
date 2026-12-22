import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  encodeWithinBudget,
  FRAME_LIMIT,
  LADDER,
  MAX_FRAME_CHARS,
  MAX_FRAMES,
  SET_LIMIT,
} from '../budget.js';

test('a full set plus the doorway frame fits both limits', () => {
  assert.ok(MAX_FRAME_CHARS < FRAME_LIMIT);
  assert.ok((MAX_FRAMES + 1) * MAX_FRAME_CHARS < SET_LIMIT);
  assert.equal(FRAME_LIMIT, 150_000);
  assert.equal(SET_LIMIT, 2_000_000);
});

test('a frame that already fits is encoded once, at the best setting', () => {
  const calls = [];
  const frame = encodeWithinBudget((edge, quality) => {
    calls.push([edge, quality]);
    return 'a'.repeat(1000);
  });
  assert.equal(frame.length, 1000);
  assert.deepEqual(calls, [[1280, 0.7]]);
});

test('a heavy picture is downscaled and recompressed until it fits', () => {
  // A noisy scene, roughly proportional to pixels and quality.
  const render = (edge, quality) => 'a'.repeat(Math.round(edge * edge * quality * 0.6));
  const frame = encodeWithinBudget(render);
  assert.ok(frame.length <= MAX_FRAME_CHARS);
  assert.ok(render(...LADDER[0]).length > MAX_FRAME_CHARS);
});

test('a frame that can never fit, or did not encode, is dropped', () => {
  assert.equal(encodeWithinBudget(() => 'a'.repeat(MAX_FRAME_CHARS + 1)), null);
  assert.equal(encodeWithinBudget(() => ''), null);
});

test('the ladder only ever gets smaller', () => {
  for (let i = 1; i < LADDER.length; i++) {
    const [edge, quality] = LADDER[i];
    const [before, beforeQuality] = LADDER[i - 1];
    assert.ok(edge < before || (edge === before && quality < beforeQuality));
  }
});
