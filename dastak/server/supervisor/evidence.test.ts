import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import sharp from 'sharp';

import type { VisitCapture, VisitResult } from '../../contracts';
import { closeVisitStore } from '../db/visits';
import {
  caregiverVoice,
  dHash,
  hamming,
  mergeEvidence,
  minutesBetween,
  sha256,
  skipEvidence,
  speakersIn,
  visitEvidence,
} from './evidence';
import { recordAnalysed, recordConfirmed, recordSkipped } from './record';
import { evidenceOnDays, getEvidence } from './store';

/** A synthetic picture: a gradient, optionally with a dark block. No real doorway. */
async function picture(block: boolean, width = 120): Promise<string> {
  const pixels = Buffer.alloc(width * 80 * 3);
  for (let y = 0; y < 80; y++) {
    for (let x = 0; x < width; x++) {
      const dark = block && x > width / 2 && y > 20 && y < 60;
      const value = dark ? 10 : Math.round((x / width) * 255);
      pixels.fill(value, (y * width + x) * 3, (y * width + x) * 3 + 3);
    }
  }
  const jpeg = await sharp(pixels, { raw: { width, height: 80, channels: 3 } }).jpeg().toBuffer();
  return jpeg.toString('base64');
}

const result = (over: Partial<VisitResult> = {}): VisitResult => ({
  household: { headName: 'Test Head', memberCount: 3, landmark: '', boundaryCode: '', lat: 12.9364, lng: 77.6191 },
  individuals: [
    { name: 'Test Head', isHead: true, age: 30 },
    { name: 'Child A', isHead: false, age: 2 },
  ],
  scenario: { id: 'normal_delivery', confidence: 0.9 },
  sop: [
    { item: 'Hand over the tablets for days 2 and 3', kind: 'action', status: 'missed' },
    { item: 'Something no SOP step says', kind: 'message', status: 'missed' },
  ],
  delivery: [{ individualIndex: 1, product: 'SPAQ 2', packGiven: 'SPAQ 2', status: 'delivered' }],
  eligibility: [{ individualIndex: 1, sick: false, fever: false, spaqRecently: false }],
  gaps: [],
  hcmOutcome: 'delivered',
  allClear: true,
  summarySpoken: '',
  ...over,
});

const capture = (over: Partial<VisitCapture> = {}): VisitCapture => ({
  visitId: 'v-1',
  workerId: 'w-1',
  startedAt: '2026-12-23T05:00:00.000Z',
  endedAt: '2026-12-23T05:04:30.000Z',
  gps: { lat: 12.9364, lng: 77.6191, accuracyM: 8 },
  doorwayFrame: '',
  frames: [],
  transcript: 'Test transcript.',
  round: 1,
  ...over,
});

test('the same picture gives the same dHash; a different one does not', async () => {
  const plain = await picture(false);
  const resized = await picture(false, 160);
  const blocked = await picture(true);
  const a = (await dHash(plain))!;
  assert.match(a, /^[0-9a-f]{16}$/);
  assert.ok(hamming(a, (await dHash(resized))!) <= 6, 'a resized copy stays close');
  assert.ok(hamming(a, (await dHash(blocked))!) > 6, 'a different picture is far');
  assert.equal(await dHash(''), null);
  assert.equal(await dHash(Buffer.from('not an image').toString('base64')), null);
});

test('hamming counts differing bits', () => {
  assert.equal(hamming('0000000000000000', '0000000000000000'), 0);
  assert.equal(hamming('0000000000000000', 'ffffffffffffffff'), 64);
  assert.equal(hamming('000000000000000f', '0000000000000001'), 3);
});

test('speaker labels are found in their usual spellings', () => {
  assert.deepEqual([...speakersIn('Speaker 1: hello\nspeaker_2: hi\n[S3]: yes')], ['speaker1', 'speaker2', 's3']);
  assert.equal(speakersIn('Hello, how is the child?').size, 0);
});

test('caregiver voice: speakers first, then the family\'s answers', () => {
  const one = 'Speaker 1: Is the child sick?\nSpeaker 1: No.';
  const two = 'Speaker 1: Is the child sick?\nSpeaker 2: No.';
  assert.deepEqual(caregiverVoice(two, null), { voice: 'heard', source: 'speakers' });
  assert.deepEqual(caregiverVoice(one, result()), { voice: 'not_heard', source: 'speakers' });

  assert.deepEqual(caregiverVoice('plain', result()), { voice: 'heard', source: 'answers' });
  const unasked = result({ eligibility: [{ individualIndex: 1, sick: null, fever: null, spaqRecently: null }] });
  assert.deepEqual(caregiverVoice('plain', unasked), { voice: 'not_heard', source: 'answers' });
  const refusal = result({
    eligibility: [],
    delivery: [{ individualIndex: 1, product: 'SPAQ 2', status: 'refused', refusalReason: 'fear' }],
  });
  assert.equal(caregiverVoice('plain', refusal).voice, 'heard');
  assert.deepEqual(caregiverVoice('plain', result({ delivery: [] })), { voice: 'unknown', source: 'none' });
});

test('minutes are rounded to a tenth and need both ends', () => {
  assert.equal(minutesBetween('2026-12-23T05:00:00Z', '2026-12-23T05:01:30Z'), 1.5);
  assert.equal(minutesBetween(null, '2026-12-23T05:01:30Z'), null);
  assert.equal(minutesBetween('2026-12-23T05:02:00Z', '2026-12-23T05:01:30Z'), null);
});

test('visit evidence keeps hashes and facts, never a photo or a name', async () => {
  const door = await picture(false);
  const frame = await picture(true);
  const evidence = await visitEvidence('analysed', capture({ doorwayFrame: door, frames: [frame] }), result());
  const stored = () => JSON.stringify(evidence);

  assert.equal(evidence.minutes, 4.5);
  assert.equal(evidence.accuracyM, 8);
  assert.deepEqual(evidence.photoSha256, [sha256(door), sha256(frame)]);
  assert.match(evidence.doorwayDhash!, /^[0-9a-f]{16}$/);
  assert.equal(evidence.caregiverVoice, 'heard');
  assert.deepEqual(evidence.children, [
    {
      index: 1,
      status: 'delivered',
      product: 'SPAQ 2',
      packSeen: true,
      ageBand: 'spaq_2',
      ageBandMonths: [12, 59],
      due: 'SPAQ 2',
      given: 'SPAQ 2',
      sick: false,
      fever: false,
      refusalReasonGiven: false,
      referralReason: null,
    },
  ]);
  // The SOP check keeps the step id, not its wording; a line that matches no step is dropped.
  assert.deepEqual(evidence.sop, [{ id: 'normal.handover', status: 'missed' }]);
  assert.ok(!stored().includes('Hand over the tablets'), 'no SOP wording');
  assert.ok(!stored().includes(door) && !stored().includes(frame), 'no photo');
  assert.ok(!stored().includes('Child A') && !stored().includes('Test Head'), 'no name');
  assert.ok(!stored().includes('Test transcript'), 'no transcript');
});

test('no GPS fix is unknown, not the Gulf of Guinea', async () => {
  const evidence = await visitEvidence('analysed', capture({ gps: { lat: 0, lng: 0, accuracyM: 0 } }), result());
  assert.equal(evidence.lat, null);
  assert.equal(evidence.accuracyM, null);
});

test('a wrong pack: the band comes from the age, the product from the pack named', async () => {
  const infant = result({
    individuals: [
      { name: 'Test Head', isHead: true, age: 30 },
      { name: 'Child A', isHead: false, age: 10 / 12 },
    ],
    delivery: [{ individualIndex: 1, product: 'SPAQ 1', packGiven: 'spaq 2', status: 'delivered' }],
  });
  const [child] = (await visitEvidence('confirmed', capture(), infant)).children;
  assert.deepEqual(
    [child!.ageBand, child!.ageBandMonths, child!.due, child!.given],
    ['spaq_1', [3, 11], 'SPAQ 1', 'SPAQ 2'],
  );
  // "spaq" alone names no product, and an unknown age has no band.
  const vague = result({
    individuals: [{ name: 'Test Head', isHead: true }, { name: 'Child A', isHead: false }],
    delivery: [{ individualIndex: 1, product: 'SPAQ 1', packGiven: 'spaq', status: 'delivered' }],
  });
  const [unknown] = (await visitEvidence('confirmed', capture(), vague)).children;
  assert.deepEqual([unknown!.ageBand, unknown!.due, unknown!.given], [null, null, null]);
});

test('a sick child dosed is a breach', async () => {
  const sick = result({ eligibility: [{ individualIndex: 1, sick: true, fever: false, spaqRecently: false }] });
  assert.deepEqual((await visitEvidence('confirmed', capture(), sick)).breaches, ['sick child dosed']);
});

test('confirm keeps the photo hashes analyse took', async () => {
  const door = await picture(false);
  const analysed = await visitEvidence('analysed', capture({ doorwayFrame: door }), result());
  const confirmed = await visitEvidence(
    'confirmed',
    capture({ endedAt: '2026-12-23T05:06:00.000Z' }),
    result(),
  );
  const merged = mergeEvidence(analysed, confirmed);
  assert.equal(merged.stage, 'confirmed');
  assert.equal(merged.doorwayDhash, analysed.doorwayDhash);
  assert.deepEqual(merged.photoSha256, [sha256(door)]);
  assert.equal(merged.minutes, 6);
});

test('a skip keeps whether a reason was given, not the words', async () => {
  const skip = await skipEvidence({
    visitId: 's-1',
    lat: 12.9,
    lng: 77.6,
    doorwayFrame: '',
    reason: 'closed',
    spokenReason: 'nobody home',
    headName: '',
    hcmOutcome: 'closed',
  });
  assert.equal(skip.skipReasonGiven, true);
  assert.ok(!JSON.stringify(skip).includes('nobody home'));
});

test('the hooks save to SQLite and fold analyse, confirm and skip together', async () => {
  await closeVisitStore();
  process.env.DASTAK_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dastak-sup-')), 'v.db');
  try {
    const door = await picture(false);
    await recordAnalysed(capture({ doorwayFrame: door }), result());
    const saved = await recordConfirmed(capture(), result());
    assert.equal(saved?.stage, 'confirmed');
    assert.equal((await getEvidence('v-1'))?.doorwayDhash, saved?.doorwayDhash);

    await recordSkipped({
      visitId: 's-1',
      lat: 12.9,
      lng: 77.6,
      doorwayFrame: '',
      reason: 'refused',
      spokenReason: '',
      headName: '',
      hcmOutcome: 'closed',
    });
    assert.ok((await evidenceOnDays(['2026-12-23'])).some((e) => e.visitId === 'v-1'));
    assert.deepEqual(await evidenceOnDays(['2000-01-01']), []);
    assert.equal((await getEvidence('s-1'))?.skipReasonGiven, false);
  } finally {
    await closeVisitStore();
    delete process.env.DASTAK_DB_PATH;
  }
});
