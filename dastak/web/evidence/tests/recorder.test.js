import assert from 'node:assert/strict';
import { test } from 'node:test';

import { BITS_PER_SECOND, MAX_BYTES, MicRecorder, toBase64 } from '../recorder.js';

function fakeEnv() {
  const seen = { stopped: 0, options: null, recorder: null };
  const stream = { getTracks: () => [{ stop: () => seen.stopped++ }] };
  class FakeRecorder {
    static isTypeSupported = () => true;
    state = 'inactive';
    mimeType = 'audio/webm;codecs=opus';
    constructor(_stream, options) {
      seen.options = options;
      seen.recorder = this;
    }
    start() {
      this.state = 'recording';
      this.ondataavailable({ data: new Blob(['abc']) });
    }
    stop() {
      this.state = 'inactive';
      this.ondataavailable({ data: new Blob(['def']) });
      this.onstop();
    }
  }
  return { seen, env: { getUserMedia: async () => stream, MediaRecorder: FakeRecorder } };
}

const constraints = async () => ({ audio: true });

test('records low-bitrate opus and releases its stream', async () => {
  const { env, seen } = fakeEnv();
  const recorder = new MicRecorder(env);
  await recorder.start(constraints);
  const recording = await recorder.stop();
  assert.deepEqual(recording.audio, { mimeType: 'audio/webm', base64: btoa('abcdef') });
  assert.equal(recording.bytes, 6);
  assert.deepEqual(seen.options, { audioBitsPerSecond: BITS_PER_SECOND, mimeType: 'audio/webm;codecs=opus' });
  assert.equal(seen.stopped, 1);
});

test('a blocked microphone gives a reason instead of throwing', async () => {
  const { env } = fakeEnv();
  env.getUserMedia = async () => {
    throw Object.assign(new Error('no'), { name: 'NotAllowedError' });
  };
  const recorder = new MicRecorder(env);
  await recorder.start(constraints);
  assert.deepEqual(await recorder.stop(), {
    audio: null,
    bytes: 0,
    problem: 'could not record (NotAllowedError)',
  });
});

test('stopping before the microphone opens releases it', async () => {
  const { env, seen } = fakeEnv();
  const recorder = new MicRecorder(env);
  const opening = recorder.start(constraints);
  const recording = await recorder.stop();
  await opening;
  assert.equal(recording.audio, null);
  assert.equal(seen.stopped, 1);
});

test('keeps what it had when recording ended early', async () => {
  const { env, seen } = fakeEnv();
  const recorder = new MicRecorder(env);
  await recorder.start(constraints);
  seen.recorder.stop(); // what the browser does when the track ends
  const recording = await recorder.stop();
  assert.equal(recording.audio.base64, btoa('abcdef'));
  assert.equal(recording.problem, 'recording ended early');
});

test('stops at the size limit and keeps what fits', async () => {
  const { env, seen } = fakeEnv();
  const recorder = new MicRecorder(env);
  await recorder.start(constraints);
  seen.recorder.ondataavailable({ data: new Blob([new Uint8Array(MAX_BYTES)]) });
  const recording = await recorder.stop();
  assert.equal(recording.audio.base64, btoa('abc'));
  assert.equal(recording.problem, 'recording stopped at the size limit');
  assert.equal(seen.recorder.state, 'inactive');
});

test('base64 is right past one chunk', async () => {
  const bytes = new Uint8Array(100_000).map((_, i) => i % 251);
  assert.equal(await toBase64(new Blob([bytes])), Buffer.from(bytes).toString('base64'));
});
