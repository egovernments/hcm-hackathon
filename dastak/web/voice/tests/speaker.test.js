import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ATTEMPTS, END_MS, MS_PER_CHAR, START_MS, SpeechQueue, sayWatched } from '../speaker.js';

/** A voice whose lines finish only when the test says so. (#221's fake, now also hearing onSaid.) */
function fake() {
  const said = [];
  const busy = [];
  const finish = [];
  const outcomes = [];
  let cancelled = 0;
  const queue = new SpeechQueue(
    (text) => new Promise((resolve, reject) => { said.push(text); finish.push({ resolve, reject }); }),
    () => cancelled++,
    (value) => busy.push(value),
    (text, spoken) => outcomes.push([text, spoken]),
  );
  return { queue, said, busy, finish, outcomes, cancelled: () => cancelled };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

test('says one thing at a time, in order, busy from first to last', async () => {
  const { queue, said, busy, finish, outcomes } = fake();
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
  assert.deepEqual(outcomes, [['one', 'spoken'], ['two', 'spoken']]);
});

test('blank text says nothing and does not mark the queue busy', async () => {
  const { queue, said, busy, outcomes } = fake();
  await queue.speak('  ');
  assert.deepEqual([said, busy, outcomes], [[], [], []]);
});

test('a line that fails does not block the next one', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { queue, said, finish, busy, outcomes } = fake();
  queue.speak('one');
  const last = queue.speak('two');
  await tick();
  finish[0].reject(new Error('no voice'));
  await tick();
  finish[1].resolve();
  await last;
  assert.deepEqual(said, ['one', 'two']);
  assert.deepEqual(busy, [true, false]);
  assert.deepEqual(outcomes, [['one', 'failed'], ['two', 'spoken']]);
});

test('clear cancels the current line, drops the rest and still settles', async () => {
  const { queue, said, finish, busy, outcomes, cancelled } = fake();
  queue.speak('one');
  const dropped = queue.speak('two');
  await tick();
  queue.clear();
  assert.equal(cancelled(), 1);
  finish[0].resolve();
  await dropped;
  assert.deepEqual(said, ['one']);
  assert.deepEqual(busy, [true, false]);
  assert.deepEqual(outcomes, [], 'cleared lines are not reported');
  queue.clear();
  assert.equal(cancelled(), 1, 'nothing to cancel when idle');
});

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

/**
 * Fake speech. `plan` says how each try behaves, in order: `ok` starts and
 * ends at once, `silent` never starts, `hang` starts and never ends, `error`
 * fails. Tries beyond the plan are `ok`.
 */
function fakeSynth(plan = []) {
  const synth = {
    resets: 0,
    tries: [],
    current: null,
    reset() {
      synth.resets++;
    },
    detach() {
      synth.current = null;
    },
    utter(sentence, attempt, events) {
      synth.tries.push({ sentence, attempt });
      synth.current = events;
      const how = plan.shift() ?? 'ok';
      if (how === 'ok') {
        events.start();
        queueMicrotask(() => synth.current?.end());
      } else if (how === 'hang') events.start();
      else if (how === 'error') queueMicrotask(() => synth.current?.error('synthesis-failed'));
      else if (how === 'throw') throw new TypeError('bad');
    },
  };
  return synth;
}

test('a sentence that plays is spoken once, after a reset', async () => {
  const synth = fakeSynth();
  const result = await sayWatched(synth, 'Checking', () => false);
  assert.deepEqual(result, { spoken: 'spoken', problems: [] });
  assert.equal(synth.tries.length, 1);
  assert.equal(synth.resets, 1, 'cancel before speaking');
});

test('a sentence that never starts is retried after START_MS', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const synth = fakeSynth(['silent']);
  const said = sayWatched(synth, 'All good', () => false);
  await flush();
  t.mock.timers.tick(START_MS - 1);
  await flush();
  assert.equal(synth.tries.length, 1);
  t.mock.timers.tick(1);
  await flush();
  assert.deepEqual(synth.tries.map((x) => x.attempt), [1, 2]);
  assert.deepEqual(await said, { spoken: 'spoken', problems: ['no-start'] });
});

test('a sentence that starts and never ends is retried after END_MS', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const synth = fakeSynth(['hang']);
  const said = sayWatched(synth, 'All good', () => false);
  await flush();
  t.mock.timers.tick(END_MS - 1);
  await flush();
  assert.equal(synth.tries.length, 1, 'started, so START_MS no longer applies');
  t.mock.timers.tick(1);
  await flush();
  assert.deepEqual(await said, { spoken: 'spoken', problems: ['no-end'] });
});

test('a very long sentence gets longer than END_MS to finish', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const long = 'word '.repeat(80).trim();
  const synth = fakeSynth(['hang']);
  const said = sayWatched(synth, long, () => false);
  await flush();
  t.mock.timers.tick(END_MS);
  await flush();
  assert.equal(synth.tries.length, 1);
  t.mock.timers.tick(long.length * MS_PER_CHAR - END_MS);
  await flush();
  assert.deepEqual((await said).problems, ['no-end']);
});

test('an error is retried at once, and two failures give up', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const synth = fakeSynth(['error', 'silent']);
  const said = sayWatched(synth, 'Checking', () => false);
  await flush();
  assert.equal(synth.tries.length, 2);
  t.mock.timers.tick(START_MS);
  await flush();
  assert.deepEqual(await said, { spoken: 'failed', problems: ['error:synthesis-failed', 'no-start'] });
  assert.equal(synth.tries.length, ATTEMPTS);
});

test('a synth that throws counts as a failed try', async () => {
  const synth = fakeSynth(['throw']);
  assert.deepEqual(await sayWatched(synth, 'Checking', () => false), {
    spoken: 'spoken',
    problems: ['error:TypeError'],
  });
});

test('a hush is never retried', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let hushed = false;
  const synth = fakeSynth(['hang']);
  const said = sayWatched(synth, 'Checking', () => hushed);
  await flush();
  hushed = true;
  synth.current.error('interrupted');
  assert.deepEqual(await said, { spoken: 'hushed', problems: [] });
  assert.equal(synth.tries.length, 1);
});

test('events from an abandoned try are ignored', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const synth = fakeSynth(['silent', 'hang']);
  let first;
  const utter = synth.utter;
  synth.utter = (sentence, attempt, events) => {
    if (attempt === 1) first = events;
    utter(sentence, attempt, events);
  };
  const said = sayWatched(synth, 'Checking', () => false);
  await flush();
  t.mock.timers.tick(START_MS);
  await flush();
  first.end(); // late end of the cancelled first try
  await flush();
  let done = false;
  void said.then(() => (done = true));
  await flush();
  assert.equal(done, false, 'still waiting for the second try');
  synth.current.end();
  assert.deepEqual(await said, { spoken: 'spoken', problems: ['no-start'] });
});

test('the queue reports how each message went, and failures do not block it', async () => {
  const outcomes = [];
  const busy = [];
  const queue = new SpeechQueue(
    async (text) => (text === 'bad' ? 'failed' : text === 'void' ? undefined : 'spoken'),
    () => {},
    (b) => busy.push(b),
    (text, spoken) => outcomes.push([text, spoken]),
  );
  queue.speak('bad');
  queue.speak('void');
  await queue.speak('good');
  assert.deepEqual(outcomes, [
    ['bad', 'failed'],
    ['void', 'spoken'],
    ['good', 'spoken'],
  ]);
  assert.deepEqual(busy, [true, false]);
});

test('the queue passes on the voice a message was said in (#455)', async () => {
  const outcomes = [];
  const queue = new SpeechQueue(
    async (text) => (text === 'plain' ? 'spoken' : { spoken: 'spoken', voice: 'English India' }),
    () => {},
    () => {},
    (text, spoken, voice) => outcomes.push([text, spoken, voice]),
  );
  queue.speak('plain');
  await queue.speak('voiced');
  assert.deepEqual(outcomes, [
    ['plain', 'spoken', undefined],
    ['voiced', 'spoken', 'English India'],
  ]);
});

test('a caller can allow more tries than ATTEMPTS (#455)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const synth = fakeSynth(['error', 'error']);
  const said = sayWatched(synth, 'Checking', () => false, ATTEMPTS + 1);
  for (let i = 0; i < 5; i++) await Promise.resolve();
  assert.deepEqual((await said).spoken, 'spoken');
  assert.deepEqual(
    synth.tries.map((one) => one.attempt),
    [1, 2, 3],
  );
});

test('a message that throws is reported as failed', async (t) => {
  t.mock.method(console, 'error', () => {});
  const outcomes = [];
  const queue = new SpeechQueue(
    () => Promise.reject(new Error('synth')),
    () => {},
    () => {},
    (text, spoken) => outcomes.push(spoken),
  );
  await queue.speak('x');
  assert.deepEqual(outcomes, ['failed']);
});

test('messages dropped by clear() are not reported', async () => {
  const outcomes = [];
  let finish;
  const queue = new SpeechQueue(
    () => new Promise((resolve) => (finish = resolve)),
    () => finish('hushed'),
    () => {},
    (text) => outcomes.push(text),
  );
  queue.speak('one');
  const last = queue.speak('two');
  await flush();
  queue.clear();
  await last;
  assert.deepEqual(outcomes, []);
});

test('thirty minutes of lines through a synth that stalls now and then are all spoken', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  // Every seventh try never starts and every eleventh hangs, but never twice running:
  // the stalls seen on Android, which a reset clears.
  let n = 0;
  let last = 'ok';
  const plan = [];
  const synth = fakeSynth(plan);
  const utter = synth.utter;
  synth.utter = (sentence, attempt, events) => {
    n++;
    const how = last === 'ok' && n % 11 === 0 ? 'hang' : last === 'ok' && n % 7 === 0 ? 'silent' : 'ok';
    last = how;
    plan.push(how);
    utter(sentence, attempt, events);
  };
  const outcomes = [];
  const stalls = [];
  const queue = new SpeechQueue(
    async (text) => {
      const result = await sayWatched(synth, text, () => false);
      stalls.push(...result.problems);
      return result.spoken;
    },
    () => {},
    () => {},
    (text, spoken) => outcomes.push(spoken),
  );
  // A line every 10 s for 30 minutes.
  for (let second = 0; second < 30 * 60; second += 10) {
    void queue.speak(`line ${second}`);
    for (let ms = 0; ms < 10_000; ms += 500) {
      t.mock.timers.tick(500);
      await flush();
    }
  }
  assert.equal(outcomes.length, 180);
  assert.deepEqual([...new Set(outcomes)], ['spoken']);
  assert.ok(stalls.includes('no-start') && stalls.includes('no-end'), 'both stalls happened');
  assert.ok(stalls.length > 20);
});

test('a sound takes its turn in the queue, busy throughout, with no onSaid', async () => {
  const { queue, said, busy, finish, outcomes } = fake();
  const order = [];
  queue.speak('one');
  queue.play(async () => order.push(`sound after ${said.length} lines`));
  const last = queue.speak('two');
  await tick();
  assert.deepEqual(order, [], 'not over the first line');
  finish[0].resolve();
  await tick();
  assert.deepEqual(order, ['sound after 1 lines']);
  finish[1].resolve();
  await last;
  assert.deepEqual(busy, [true, false]);
  assert.deepEqual(outcomes, [['one', 'spoken'], ['two', 'spoken']]);
});

test('each item waits quietMs first, and one cleared meanwhile is dropped', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const said = [];
  const queue = new SpeechQueue(
    async (text) => void said.push(text),
    () => {},
    () => {},
    () => {},
    () => 300,
  );
  queue.speak('dropped');
  await Promise.resolve();
  t.mock.timers.tick(200);
  queue.clear();
  t.mock.timers.tick(200);
  await tick();
  assert.deepEqual(said, []);
  queue.speak('said');
  await Promise.resolve();
  t.mock.timers.tick(300);
  for (let i = 0; i < 5; i++) await Promise.resolve();
  assert.deepEqual(said, ['said']);
});
