import assert from 'node:assert/strict';
import { test } from 'node:test';

import { SpeechQueue } from '../speaker.js';

/** A voice whose lines finish only when the test says so. */
function fake() {
  const said = [];
  const busy = [];
  const finish = [];
  let cancelled = 0;
  const queue = new SpeechQueue(
    (text) => new Promise((resolve, reject) => { said.push(text); finish.push({ resolve, reject }); }),
    () => cancelled++,
    (value) => busy.push(value),
  );
  return { queue, said, busy, finish, cancelled: () => cancelled };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

test('says one thing at a time, in order, busy from first to last', async () => {
  const { queue, said, busy, finish } = fake();
  queue.speak('one');
  const last = queue.speak('two');
  await tick();
  assert.deepEqual(said, ['one']);
  finish[0].resolve();
  await tick();
  assert.deepEqual(said, ['one', 'two']);
  assert.deepEqual(busy, [true]);
  finish[1].resolve();
  await last;
  assert.deepEqual(busy, [true, false]);
});

test('blank text says nothing and does not mark the queue busy', async () => {
  const { queue, said, busy } = fake();
  await queue.speak('  ');
  assert.deepEqual([said, busy], [[], []]);
});

test('a line that fails does not block the next one', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { queue, said, finish, busy } = fake();
  queue.speak('one');
  const last = queue.speak('two');
  await tick();
  finish[0].reject(new Error('no voice'));
  await tick();
  finish[1].resolve();
  await last;
  assert.deepEqual(said, ['one', 'two']);
  assert.deepEqual(busy, [true, false]);
});

test('clear cancels the current line, drops the rest and still settles', async () => {
  const { queue, said, finish, busy, cancelled } = fake();
  queue.speak('one');
  const dropped = queue.speak('two');
  await tick();
  queue.clear();
  assert.equal(cancelled(), 1);
  finish[0].resolve();
  await dropped;
  assert.deepEqual(said, ['one']);
  assert.deepEqual(busy, [true, false]);
  queue.clear();
  assert.equal(cancelled(), 1, 'nothing to cancel when idle');
});
