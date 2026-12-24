import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DEFAULT_GATE, VoiceGate, rms } from '../gate.js';

const BLOCK = 1600;

/** Repeatable pseudo-random hiss, like a quiet room through auto gain. */
function noise(level, seed = 1) {
  let state = seed;
  const block = new Int16Array(BLOCK);
  for (let i = 0; i < BLOCK; i++) {
    state = (state * 1103515245 + 12345) % 2 ** 31;
    block[i] = Math.round((state / 2 ** 31 - 0.5) * 2 * level * Math.sqrt(3));
  }
  return block;
}

/** A vowel-like tone, standing in for speech. */
const voice = (amplitude) =>
  Int16Array.from({ length: BLOCK }, (_, i) => Math.round(amplitude * Math.sin((2 * Math.PI * 220 * i) / 16000)));

const silent = (block) => block.every((sample) => sample === 0);

test('silence goes out as silence', () => {
  const gate = new VoiceGate();
  for (let i = 0; i < 50; i++) assert.ok(silent(gate.push(new Int16Array(BLOCK))));
});

test('steady room hiss is sent as silence, however loud auto gain makes it', () => {
  for (const level of [80, 400, 1500]) {
    const gate = new VoiceGate();
    for (let i = 0; i < 300; i++) assert.ok(silent(gate.push(noise(level, i + 1))), `level ${level}, block ${i}`);
  }
});

test('speech over hiss gets through, with a block before it and a short hold after', () => {
  const gate = new VoiceGate();
  const blocks = [
    ...Array.from({ length: 20 }, (_, i) => noise(300, i + 1)),
    ...Array.from({ length: 5 }, () => voice(4000)),
    ...Array.from({ length: 20 }, (_, i) => noise(300, i + 100)),
  ];
  // Each block comes out one block late.
  const out = blocks.map((block) => gate.push(block));
  const sent = out.map((block) => !silent(block));
  const firstSpeech = 20 + 1;
  assert.deepEqual(sent.slice(0, firstSpeech - 1), Array(firstSpeech - 1).fill(false), 'hiss before');
  assert.equal(sent[firstSpeech - 1], true, 'the block before the word');
  assert.ok(sent.slice(firstSpeech, firstSpeech + 5).every(Boolean), 'the word');
  const after = sent.slice(firstSpeech + 5);
  assert.ok(after.slice(0, DEFAULT_GATE.hold - 1).every(Boolean), 'the hold');
  assert.ok(after.slice(DEFAULT_GATE.hold + 1).every((s) => !s), 'hiss after');
  // What goes out is the microphone's own audio, untouched.
  assert.deepEqual(out[firstSpeech], blocks[firstSpeech - 1]);
});

test('a sound barely above a near-silent floor is not voice', () => {
  const gate = new VoiceGate();
  for (let i = 0; i < 20; i++) gate.push(noise(5, i + 1));
  assert.ok(rms(noise(40)) > 5 * DEFAULT_GATE.ratio);
  for (let i = 0; i < 5; i++) assert.ok(silent(gate.push(noise(40, i + 50))));
});

test('reset drops the block in hand', () => {
  const gate = new VoiceGate();
  gate.push(voice(4000));
  gate.reset();
  assert.ok(silent(gate.push(voice(4000))));
});
