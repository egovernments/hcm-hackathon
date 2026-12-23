import assert from 'node:assert/strict';
import { test } from 'node:test';

import { audioMessage, limitKeyTerms, readMessage, SAMPLE_RATE, SCRIBE_URL, scribeUrl } from '../scribe.js';

const read = (message) => readMessage(JSON.stringify(message));

test('key terms stop at 100, or at 1000 characters', () => {
  assert.equal(limitKeyTerms(Array(150).fill('a')).length, 100);
  assert.deepEqual(limitKeyTerms(['a'.repeat(600), 'b'.repeat(500), 'c']), ['a'.repeat(600)]);
});

test('the URL carries the token, format and key terms; timestamps only when asked', () => {
  const url = new URL(scribeUrl('tok', ['Dastak', 'Dastak done']));
  assert.equal(url.origin + url.pathname, SCRIBE_URL);
  assert.equal(url.searchParams.get('token'), 'tok');
  assert.equal(url.searchParams.get('audio_format'), `pcm_${SAMPLE_RATE}`);
  assert.equal(url.searchParams.get('commit_strategy'), 'vad');
  assert.deepEqual(url.searchParams.getAll('keyterms'), ['Dastak', 'Dastak done']);
  assert.equal(url.searchParams.has('include_timestamps'), false);
  assert.equal(new URL(scribeUrl('tok', [], true)).searchParams.get('include_timestamps'), 'true');
});

test('audio goes as base64 of the PCM bytes, only the view given', () => {
  const samples = new Int16Array(50_000).map((_, i) => i % 300);
  const view = samples.subarray(10, 40_010);
  const message = JSON.parse(audioMessage(view, true));
  assert.equal(message.message_type, 'input_audio_chunk');
  assert.equal(message.commit, true);
  assert.equal(message.sample_rate, SAMPLE_RATE);
  assert.deepEqual(
    Buffer.from(message.audio_base_64, 'base64'),
    Buffer.from(view.buffer, view.byteOffset, view.byteLength),
  );
});

test('reads the transcript messages', () => {
  assert.deepEqual(read({ message_type: 'session_started' }), { type: 'ready' });
  assert.deepEqual(read({ message_type: 'partial_transcript', text: 'da' }), { type: 'partial', text: 'da' });
  assert.deepEqual(read({ message_type: 'committed_transcript' }), { type: 'committed', text: '' });
});

test('scored words drop spacing and keep only a finite score', () => {
  const words = [
    { type: 'word', text: 'Dastak', logprob: -0.1 },
    { type: 'spacing', text: ' ' },
    { type: 'word', text: 'done', logprob: 'high' },
    null,
  ];
  assert.deepEqual(read({ message_type: 'committed_transcript_with_timestamps', text: 'Dastak done', words }), {
    type: 'scored',
    text: 'Dastak done',
    words: [{ text: 'Dastak', logprob: -0.1 }, { text: 'done' }],
  });
});

test('an error fails the session unless it is one that leaves it open', () => {
  assert.deepEqual(read({ message_type: 'commit_throttled', error: 'x' }), { type: 'failed', reason: 'commit_throttled' });
  assert.deepEqual(read({ message_type: 'warning', error: 'x' }), { type: 'ignore' });
  assert.deepEqual(read({ message_type: 'something_new' }), { type: 'ignore' });
  assert.deepEqual(readMessage('not json'), { type: 'ignore' });
});
