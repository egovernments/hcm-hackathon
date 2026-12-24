import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  PHONE_SOUNDS_KEY,
  SOUNDS_OFF,
  SOUND_SHAPES,
  TICK_EVERY_MS,
  TICK_FIRST_MS,
  Ticker,
  applySoundsParam,
  effectiveSounds,
  fetchSounds,
  readPhoneSounds,
  readSounds,
  soundMs,
  writePhoneSounds,
} from '../sounds.js';

const ALL_ON = { enabled: true, processing: true, saved: true, failed: true };

function store(initial = {}) {
  const values = { ...initial };
  return { values, getItem: (key) => values[key] ?? null, setItem: (key, value) => (values[key] = value) };
}
const broken = {
  getItem() {
    throw new Error('SecurityError');
  },
  setItem() {
    throw new Error('QuotaExceededError');
  },
};

test('campaign switches: off unless enabled is true; then each is on unless turned off alone', () => {
  assert.deepEqual(readSounds(undefined), SOUNDS_OFF);
  assert.deepEqual(readSounds(null), SOUNDS_OFF);
  assert.deepEqual(readSounds({ enabled: false, processing: true }), SOUNDS_OFF);
  assert.deepEqual(readSounds({ enabled: 'true' }), SOUNDS_OFF);
  assert.deepEqual(readSounds({ enabled: true }), ALL_ON);
  for (const key of ['processing', 'saved', 'failed']) {
    assert.deepEqual(readSounds({ ...ALL_ON, [key]: false }), { ...ALL_ON, [key]: false }, key);
  }
});

test('the campaign switches come from /api/voice/config; no answer means nothing', async () => {
  const answer = (ok, body) => async () => ({ ok, json: async () => body });
  assert.deepEqual(await fetchSounds(answer(true, { lang: 'en-IN', sounds: ALL_ON })), ALL_ON);
  assert.deepEqual(await fetchSounds(answer(true, { lang: 'en-IN' })), SOUNDS_OFF);
  assert.equal(await fetchSounds(answer(false, {})), undefined);
  assert.equal(
    await fetchSounds(async () => {
      throw new TypeError('offline');
    }),
    undefined,
  );
});

test('the phone can turn sounds off, never on against the campaign', () => {
  assert.deepEqual(effectiveSounds(ALL_ON, null), ALL_ON);
  assert.deepEqual(effectiveSounds(ALL_ON, 'on'), ALL_ON);
  assert.deepEqual(effectiveSounds(ALL_ON, 'off'), SOUNDS_OFF);
  assert.deepEqual(effectiveSounds(SOUNDS_OFF, 'on'), SOUNDS_OFF);
  const noTick = { ...ALL_ON, processing: false };
  assert.deepEqual(effectiveSounds(noTick, 'on'), noTick);
  // enabled false wins even if the sub-switches say true.
  assert.deepEqual(effectiveSounds({ ...ALL_ON, enabled: false }, null), SOUNDS_OFF);
});

test('?sounds=off and ?sounds=on are kept on the phone; other links leave the choice alone', () => {
  const phone = store();
  assert.equal(applySoundsParam('?log=D1', phone), null);
  assert.equal(applySoundsParam('?log=D1&sounds=off', phone), 'off');
  assert.equal(phone.values[PHONE_SOUNDS_KEY], 'off');
  assert.equal(applySoundsParam('?log=D1', phone), 'off', 'remembered');
  assert.equal(applySoundsParam('?sounds=ON', phone), 'on');
  assert.equal(applySoundsParam('', phone), 'on');
  assert.equal(applySoundsParam('?sounds=maybe', phone), 'on', 'a wrong value changes nothing');
  assert.equal(phone.values[PHONE_SOUNDS_KEY], 'on');
});

test('a phone that refuses storage still follows the link, and never throws', () => {
  assert.equal(applySoundsParam('?sounds=off', broken), 'off');
  assert.equal(applySoundsParam('', broken), null);
  assert.equal(readPhoneSounds(undefined), null);
  assert.equal(writePhoneSounds(broken, 'off'), false);
  assert.equal(writePhoneSounds(undefined, 'off'), false);
  assert.equal(readPhoneSounds(store({ [PHONE_SOUNDS_KEY]: 'junk' })), null);
});

test('every sound is short and softer than the tones, which are softer than speech', () => {
  for (const [kind, shape] of Object.entries(SOUND_SHAPES)) {
    assert.ok(shape.gain < 0.4, kind);
    assert.ok(soundMs(kind) < 600, kind);
  }
  assert.ok(soundMs('processing') < 100);
  const [first, second] = SOUND_SHAPES.saved.notes;
  assert.ok(second[0] > first[0], 'saved rises');
  const [high, low] = SOUND_SHAPES.failed.notes;
  assert.ok(low[0] < high[0], 'failed falls');
  assert.ok(high[0] < 330, 'failed is lower than the unheard tone');
});

function ticks(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const played = [];
  let busy = false;
  let at = 0;
  const ticker = new Ticker(() => played.push(at), () => busy);
  const advance = (ms) => {
    for (let i = 0; i < ms; i += 10) {
      at += 10;
      t.mock.timers.tick(10);
    }
  };
  return { ticker, played, advance, setBusy: (value) => (busy = value) };
}

test('the tick starts only once the wait passes 1 s, then comes every 1.5 s', (t) => {
  const { ticker, played, advance } = ticks(t);
  ticker.start();
  advance(TICK_FIRST_MS - 10);
  assert.deepEqual(played, [], 'a wait under 1 s ticks never');
  advance(10);
  assert.deepEqual(played, [TICK_FIRST_MS]);
  advance(TICK_EVERY_MS * 2);
  assert.deepEqual(played, [1000, 2500, 4000]);
});

test('a repeated start does not push the tick back; stop ends it at once', (t) => {
  const { ticker, played, advance } = ticks(t);
  ticker.start();
  advance(900);
  ticker.start();
  advance(100);
  assert.deepEqual(played, [1000]);
  ticker.stop();
  assert.equal(ticker.ticking, false);
  advance(10_000);
  assert.deepEqual(played, [1000]);
});

test('a tick that falls while busy is skipped, and the beat goes on', (t) => {
  const { ticker, played, advance, setBusy } = ticks(t);
  ticker.start();
  setBusy(true);
  advance(1000);
  setBusy(false);
  advance(1500);
  assert.deepEqual(played, [2500]);
});

test('a tick that throws does not stop the beat or reach the page', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(console, 'error', () => {});
  let calls = 0;
  const ticker = new Ticker(() => {
    calls++;
    throw new Error('no audio');
  }, () => false);
  ticker.start();
  t.mock.timers.tick(TICK_FIRST_MS);
  t.mock.timers.tick(TICK_EVERY_MS);
  assert.equal(calls, 2);
  ticker.stop();
});
