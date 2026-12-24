/**
 * Names in Latin letters: the 13:28 phone visit, where part of the transcript
 * came back in Hindi script and the names went to HCM and the earphone in it.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { VisitCapture } from '../../contracts';
import { analyseVisitWithModel } from './analyse';
import { toCompact } from './compact';
import { devanagariToLatin, hasNonLatin, latinName, nameInOtherScript } from './latin';
import type { RawModelResult } from './schema';
import { safeName } from './wording';

const SAID = 'Namaste, who lives here? सुरेश, माय वाइफ लक्ष्मी एंड आवर सन अर्जुन, he is 18 months.';

test('Devanagari names are written in Latin letters', () => {
  const names: Array<[string, string]> = [
    ['सुरेश', 'Suresh'],
    ['लक्ष्मी', 'Lakshmi'],
    ['अर्जुन', 'Arjun'],
    ['मोहन', 'Mohan'],
    ['रेखा', 'Rekha'],
    ['दिया', 'Diya'],
    ['कमला', 'Kamla'],
    ['फ़ातिमा', 'Fatima'],
    ['सुनीता देवी', 'Sunita Devi'],
  ];
  for (const [written, latin] of names) assert.equal(latinName(written), latin);
  assert.equal(latinName('Suresh'), 'Suresh');
  assert.equal(latinName(''), '');
  assert.equal(devanagariToLatin('near मंदिर road'), 'near mandir road');
});

test('a name in a script that cannot be read here is refused, and never spoken', () => {
  assert.equal(latinName('ಸುರೇಶ್'), null);
  assert.equal(hasNonLatin('ಸುರೇಶ್'), true);
  assert.equal(safeName('ಸುರೇಶ್'), '');
  assert.equal(safeName('अर्जुन'), '');
  assert.equal(safeName('Arjun'), 'Arjun');
});

test('a Latin name is found in a transcript that wrote it in Hindi script', () => {
  for (const name of ['Suresh', 'Lakshmi', 'Laxmi', 'Arjun']) {
    assert.equal(nameInOtherScript(SAID, name), true, name);
  }
  assert.equal(nameInOtherScript(SAID, 'Ramesh'), false);
  assert.equal(nameInOtherScript('Suresh and Arjun live here', 'Ramesh'), false);
  // A script that cannot be read here: the name cannot be checked, so it is kept.
  assert.equal(nameInOtherScript('ಸುರೇಶ್ lives here', 'Suresh'), true);
});

const capture: VisitCapture = {
  visitId: 'test-latin-1',
  workerId: 'worker-1',
  startedAt: '2026-12-23T13:28:00+05:30',
  endedAt: '2026-12-23T13:31:00+05:30',
  gps: { lat: 12.93, lng: 77.62, accuracyM: 8 },
  doorwayFrame: '',
  frames: [],
  transcript: `${SAID} Is Arjun well? Any fever? No, he is fine. Give him the tablet, I will watch.`,
  round: 1,
};

function reading(names: [string, string, string]): RawModelResult {
  const person = (name: string, ageYears: number, isHead = false) => ({
    name,
    isHead,
    ageYears,
    gender: null,
    relationship: null,
  });
  return {
    household: { headName: names[0], memberCount: 3, landmark: '', memberCountCorrection: null },
    individuals: [person(names[0], 34, true), person(names[1], 30), person(names[2], 1.5)],
    scenario: { id: 'normal_delivery', confidence: 0.9 },
    sop: [],
    delivery: [
      {
        individualIndex: 2,
        product: 'SPAQ 2',
        status: 'delivered',
        referralReason: null,
        refusalReason: null,
        recipientName: null,
        referralQuote: null,
        packGiven: null,
        absentQuote: null,
      },
    ],
    eligibility: [{ individualIndex: 2, sick: false, fever: false, spaqRecently: false }],
    photos: { dosesSeen: null, unclear: false },
    hcmOutcome: 'delivered',
  };
}

const reply = (names: [string, string, string]) => JSON.stringify(toCompact(reading(names)));
const lettersOf = (value: unknown) => JSON.stringify(value);

test('the 13:28 visit: names reach the result and every spoken line in Latin letters', async () => {
  process.env.ANTHROPIC_API_KEY ??= 'test-key';
  // The model copied the script, and the model transliterated: the same result.
  for (const names of [
    ['सुरेश', 'लक्ष्मी', 'अर्जुन'],
    ['Suresh', 'Lakshmi', 'Arjun'],
  ] as Array<[string, string, string]>) {
    const result = await analyseVisitWithModel(capture, undefined, async () => reply(names));
    assert.deepEqual(result.individuals.map((p) => p.name), ['Suresh', 'Lakshmi', 'Arjun']);
    assert.equal(result.household.headName, 'Suresh');
    assert.equal(hasNonLatin(lettersOf(result)), false);
    assert.equal(result.allClear, true);
  }
});

test('names in a script that cannot be read are asked for again, then given up on', async () => {
  process.env.ANTHROPIC_API_KEY ??= 'test-key';
  const kannada: [string, string, string] = ['ಸುರೇಶ್', 'ಲಕ್ಷ್ಮಿ', 'ಅರ್ಜುನ್'];
  const notes: string[] = [];
  const replies = [reply(kannada), reply(['Suresh', 'Lakshmi', 'Arjun'])];
  const second = await analyseVisitWithModel(
    { ...capture, transcript: 'ಸುರೇಶ್, ಲಕ್ಷ್ಮಿ, ಅರ್ಜುನ್. Any fever? No.' },
    undefined,
    async (_system, _content, retryNote) => {
      notes.push(retryNote ?? '');
      return replies.shift()!;
    },
  );
  assert.equal(notes.length, 2);
  assert.match(notes[1]!, /Latin letters/);
  assert.deepEqual(second.individuals.map((p) => p.name), ['Suresh', 'Lakshmi', 'Arjun']);

  const never = await analyseVisitWithModel(capture, undefined, async () => reply(kannada));
  assert.equal(never.allClear, false);
  assert.equal(hasNonLatin(lettersOf(never)), false);
});
