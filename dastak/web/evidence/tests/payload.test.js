import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildPayload, cameraSummary, voiceSummary } from '../payload.js';

const who = { tester: ' Sanjana ', phone: 'Pixel 7, Chrome', testId: 'C3' };

test('builds the payload the Apps Script reads', () => {
  const payload = buildPayload({
    kind: 'camera',
    who,
    summary: '12 photos,\n largest 138 KB',
    transcript: 'hello',
    photos: ['AAAA', 'data:image/jpeg;base64,BBBB', null, ''],
    audio: { mimeType: 'audio/webm', base64: 'CCCC' },
    details: { picked: 12 },
  });
  assert.deepEqual(payload, {
    kind: 'camera',
    testId: 'C3',
    tester: 'Sanjana',
    phone: 'Pixel 7, Chrome',
    summary: '12 photos, largest 138 KB',
    transcript: 'hello',
    photos: ['AAAA', 'BBBB'],
    audio: { mimeType: 'audio/webm', base64: 'CCCC' },
    details: { picked: 12 },
  });
});

test('leaves empty optional parts out', () => {
  const payload = buildPayload({ kind: 'voice', who, summary: 'x', transcript: '  ', photos: [], audio: null });
  assert.deepEqual(Object.keys(payload), ['kind', 'testId', 'tester', 'phone', 'summary']);
});

test('summarises a camera run', () => {
  const small = 'a'.repeat(50_000);
  const large = 'a'.repeat(138_000);
  assert.equal(
    cameraSummary([small, small], large, { accuracyM: 8.6 }),
    '2 photos + doorway, largest 138 KB, GPS 9 m',
  );
  assert.equal(cameraSummary([], null, null), '0 photos, no doorway, nothing to measure, no GPS');
});

test('summarises a voice run', () => {
  assert.equal(voiceSummary([]), 'no commands heard');
  assert.equal(
    voiceSummary(['Dastak', 'Dastak done', 'Dastak'], {
      Dastak: { heard: 2, wrong: 1 },
      'Dastak skip': { heard: 0, wrong: 0 },
    }),
    '3 commands heard: Dastak ×2, Dastak done ×1. Table: Dastak 2/20 (1 wrong)',
  );
});
