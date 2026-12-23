import assert from 'node:assert/strict';
import test from 'node:test';
import { parseEnv } from './env.ts';

test('the first of a repeated key wins, and quotes and comments are dropped', () => {
  const env = parseEnv('# a comment\nA=1\nB="two"\nA=3\nexport C=\'x y\'\nnot a line\n');
  assert.equal(env.get('A'), '1');
  assert.equal(env.get('B'), 'two');
  assert.equal(env.get('C'), 'x y');
  assert.equal(env.size, 3);
});
