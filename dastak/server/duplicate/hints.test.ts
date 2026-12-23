import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { boundaryHints, clearBoundaryHints, learnBoundary } from './hints';

beforeEach(() => clearBoundaryHints());

test('codes are shared within a two-decimal grid cell and not beyond it', () => {
  learnBoundary(12.9352, 77.6245, 'A');
  assert.deepEqual(boundaryHints(12.9401, 77.6239), ['A']);
  assert.deepEqual(boundaryHints(12.9452, 77.6245), []);
});

test('an empty code is ignored, and the returned list is a copy', () => {
  learnBoundary(1, 1, '');
  assert.deepEqual(boundaryHints(1, 1), []);
  learnBoundary(1, 1, 'A');
  boundaryHints(1, 1).push('B');
  assert.deepEqual(boundaryHints(1, 1), ['A']);
});

// The list runs oldest to newest; a code seen again moves to the end.
test('keeps four codes per cell, dropping the least recently seen', () => {
  for (const code of ['A', 'B', 'C', 'D', 'A', 'E']) learnBoundary(1, 1, code);
  assert.deepEqual(boundaryHints(1, 1), ['C', 'D', 'A', 'E']);
});

test('keeps 256 cells, dropping the least recently taught', () => {
  for (let i = 0; i < 256; i++) learnBoundary(i / 100, 0, 'A');
  learnBoundary(0, 0, 'B');
  learnBoundary(50, 0, 'C');
  assert.deepEqual(boundaryHints(0, 0), ['A', 'B']);
  assert.deepEqual(boundaryHints(0.01, 0), []);
  assert.deepEqual(boundaryHints(50, 0), ['C']);
});
