import assert from 'node:assert/strict';
import { test } from 'node:test';

import { describeChoice, fetchSpeechLang, loadedVoices, pickVoice } from '../voices.js';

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
