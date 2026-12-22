import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DEFAULT_AUDIO, micConstraints, pickVoice, preferredMic, sentences } from '../browser.js';
import { StubVoiceEngine } from '../stub.js';

const input = (deviceId, label) => ({ kind: 'audioinput', deviceId, label });

test('asks for the microphone only, with all three clean-ups on', () => {
  const { video, audio } = micConstraints(DEFAULT_AUDIO);
  assert.equal(video, false);
  assert.equal(audio.noiseSuppression, true);
  assert.equal(audio.echoCancellation, true);
  assert.equal(audio.autoGainControl, true);
});

test('prefers the wired earphone over the phone, its earpiece and Bluetooth', () => {
  const android = [
    input('default', 'Default'),
    input('a', 'Speakerphone'),
    input('b', 'Headset earpiece'),
    input('c', 'Bluetooth headset'),
    input('d', 'Wired headset'),
  ];
  assert.equal(preferredMic(android), 'd');
  assert.equal(preferredMic(android.slice(0, 4)), undefined);
  assert.equal(preferredMic([input('u', 'USB audio')]), 'u');
  assert.equal(preferredMic([{ kind: 'audiooutput', deviceId: 'x', label: 'Wired headphones' }]), undefined);
});

test('uses an en-IN voice, offline if there is one', () => {
  const voices = [
    { name: 'us', lang: 'en-US', localService: true },
    { name: 'net', lang: 'en-IN', localService: false },
    { name: 'local', lang: 'en_IN', localService: true },
  ];
  assert.equal(pickVoice(voices).name, 'local');
  assert.equal(pickVoice(voices.slice(0, 1)), undefined);
});

test('long messages are said sentence by sentence without splitting numbers', () => {
  assert.deepEqual(sentences('All good. Say Dastak confirm.'), ['All good.', 'Say Dastak confirm.']);
  assert.deepEqual(sentences('Weight 2.5 kilos? Ask again'), ['Weight 2.5 kilos?', 'Ask again']);
});

test('the stub runs a visit on a timer and is deaf while speaking', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const stub = new StubVoiceEngine({ everyMs: 100 });
  const commands = [];
  stub.on('command', (c) => commands.push(c));
  await stub.start();
  t.after(() => stub.stop());
  t.mock.timers.tick(100);
  assert.deepEqual(commands, ['dastak']);
  for (let i = 0; i < 8; i++) t.mock.timers.tick(100);
  assert.deepEqual(commands, ['dastak', 'dastak_done', 'dastak_confirm']);
  assert.match(stub.transcript, /18 months/);
});
