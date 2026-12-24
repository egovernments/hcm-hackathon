import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ATTEMPTS } from '../speaker.js';
import {
  CHOSEN_TRIES,
  DEFAULT_VOICE_NAME,
  VOICES_WAIT_MS,
  VoiceChooser,
  describeChoice,
  fetchSpeechLang,
  loadedVoices,
  pickVoice,
  voiceName,
} from '../voices.js';

const voice = (name, lang, localService = true) => ({ name, lang, localService });

/** A phone whose voice list is empty until `arrive()`. */
function latePhone() {
  let voices = [];
  let listener;
  return {
    getVoices: () => voices,
    addEventListener: (_type, added) => (listener = added),
    removeEventListener: () => (listener = undefined),
    arrive(list) {
      voices = list;
      listener?.();
    },
    get listening() {
      return !!listener;
    },
  };
}

test('takes the exact language, offline if there is one', () => {
  const voices = [
    voice('us', 'en-US'),
    voice('longer', 'en-IN-x-ene'),
    voice('net', 'en-IN', false),
    voice('local', 'en_IN'),
  ];
  assert.equal(pickVoice(voices, 'en-IN').name, 'local');
  assert.equal(pickVoice(voices.slice(0, 3), 'en-IN').name, 'net');
});

test('else takes a voice like it, by tag or name, offline first', () => {
  const voices = [voice('en-in-x-ene-network', 'en', false), voice('other', 'en-IN-x-ahp')];
  assert.equal(pickVoice(voices, 'en-IN').name, 'other');
  assert.equal(pickVoice(voices.slice(0, 1), 'en-IN').name, 'en-in-x-ene-network');
});

test('takes no other accent, and follows the language asked for', () => {
  const voices = [voice('us', 'en-US'), voice('hindi', 'hi-IN'), voice('Green Inn', 'en-GB')];
  assert.equal(pickVoice(voices, 'en-IN'), undefined);
  assert.equal(pickVoice(voices, 'hi-IN').name, 'hindi');
});

test('waits for a late voice list, then stops listening', async () => {
  const phone = latePhone();
  const loaded = loadedVoices(phone, 1000);
  phone.arrive([voice('local', 'en-IN')]);
  assert.equal((await loaded)[0].name, 'local');
  assert.equal(phone.listening, false);
});

test('gives up waiting on a phone that never lists voices', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const loaded = loadedVoices(latePhone(), 1000);
  t.mock.timers.tick(1000);
  assert.deepEqual(await loaded, []);
});

test('says which voice was picked, or why the default is used', () => {
  assert.equal(describeChoice([voice('Riya', 'en-IN')], 'en-IN'), 'Riya (en-IN, offline)');
  assert.match(describeChoice([voice('us', 'en-US')], 'en-IN'), /default \(no en-IN voice/);
  assert.match(describeChoice([], 'en-IN'), /listed no voices/);
  assert.match(describeChoice([], null), /no speechVoice/);
});

test('reads the language from the server, telling unset from unreachable', async () => {
  const answer = (body, ok = true) => async () => ({ ok, json: async () => body });
  assert.equal(await fetchSpeechLang(answer({ lang: 'en-IN' })), 'en-IN');
  assert.equal(await fetchSpeechLang(answer({ lang: null })), null);
  assert.equal(await fetchSpeechLang(answer({}, false)), undefined);
  assert.equal(
    await fetchSpeechLang(async () => {
      throw new Error('offline');
    }),
    undefined,
  );
});

// --- #455: every line in the chosen voice -----------------------------------

/** A phone like Android's: no voices until it sends `voiceschanged`; it can forget them again. */
function androidPhone() {
  let voices = [];
  const listeners = new Set();
  return {
    getVoices: () => voices,
    addEventListener: (_type, listener) => listeners.add(listener),
    removeEventListener: (_type, listener) => listeners.delete(listener),
    arrive(list) {
      voices = list;
      for (const listener of [...listeners]) listener();
    },
    forget() {
      voices = [];
    },
  };
}

const INDIAN = voice('English India', 'en-IN');
const PHONE = [voice('English US', 'en-US'), INDIAN];

test('the chooser picks the chosen voice once the list arrives late, and keeps it', () => {
  const phone = androidPhone();
  const chooser = new VoiceChooser(phone, () => 'en-IN');
  assert.equal(chooser.forAttempt(1), undefined);
  phone.arrive(PHONE);
  assert.equal(chooser.forAttempt(1), INDIAN);
  // Android answering with nothing while its engine restarts does not lose the voice.
  phone.forget();
  assert.equal(chooser.forAttempt(1), INDIAN);
});

test('the first line waits for voiceschanged, later lines do not wait', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const phone = androidPhone();
  const chooser = new VoiceChooser(phone, () => 'en-IN');
  let ready = false;
  const first = chooser.ready().then(() => (ready = true));
  await Promise.resolve();
  assert.equal(ready, false, 'not before the list is in');
  t.mock.timers.tick(500);
  phone.arrive(PHONE);
  await first;
  assert.equal(ready, true);
  assert.equal(chooser.forAttempt(1), INDIAN);
  phone.forget();
  await chooser.ready(); // resolves at once: no timer is ticked
});

test('a phone that never lists its voices delays only the first line, by VOICES_WAIT_MS', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const phone = androidPhone();
  const chooser = new VoiceChooser(phone, () => 'en-IN');
  let ready = false;
  const first = chooser.ready().then(() => (ready = true));
  t.mock.timers.tick(VOICES_WAIT_MS - 1);
  await Promise.resolve();
  assert.equal(ready, false);
  t.mock.timers.tick(1);
  await first;
  await chooser.ready();
  assert.equal(chooser.forAttempt(1), undefined, 'the phone default speaks');
});

test('no wait at all when the tenant sets no speech voice', async () => {
  const chooser = new VoiceChooser(androidPhone(), () => null);
  await chooser.ready();
  assert.equal(chooser.attempts(ATTEMPTS), ATTEMPTS);
});

test('a retry uses the chosen voice; the default only after it has failed twice', () => {
  const phone = androidPhone();
  phone.arrive(PHONE);
  const chooser = new VoiceChooser(phone, () => 'en-IN');
  assert.equal(chooser.attempts(ATTEMPTS), CHOSEN_TRIES + 1);
  const tries = Array.from({ length: chooser.attempts(ATTEMPTS) }, (_, i) =>
    voiceName(chooser.forAttempt(i + 1)),
  );
  assert.deepEqual(tries, ['English India', 'English India', DEFAULT_VOICE_NAME]);
});

test('with no chosen voice installed, the #232 tries are unchanged, in the default voice', () => {
  const phone = androidPhone();
  phone.arrive([voice('English US', 'en-US')]);
  const chooser = new VoiceChooser(phone, () => 'en-IN');
  assert.equal(chooser.attempts(ATTEMPTS), ATTEMPTS);
  assert.equal(chooser.forAttempt(1), undefined);
});

test('a retry picks the voice afresh, not a stale object', () => {
  const phone = androidPhone();
  phone.arrive(PHONE);
  const chooser = new VoiceChooser(phone, () => 'en-IN');
  chooser.forAttempt(1);
  const restarted = voice('English India', 'en-IN');
  phone.arrive([restarted]);
  assert.equal(chooser.forAttempt(2), restarted);
});
