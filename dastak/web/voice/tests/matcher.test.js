import assert from 'node:assert/strict';
import { test } from 'node:test';

import { findCommands, parseSegment, partsAfter, settledCommands, stripCommands } from '../matcher.js';

const COMMANDS = {
  Dastak: 'dastak',
  'Dastak done': 'dastak_done',
  'Dastak revisit': 'dastak_revisit',
  'Dastak new house': 'dastak_new_house',
  'Dastak skip': 'dastak_skip',
  'Dastak confirm': 'dastak_confirm',
  'Dastak cancel': 'dastak_cancel',
};

test('each command is found, however it is punctuated', () => {
  for (const [spoken, command] of Object.entries(COMMANDS)) {
    const variants = [
      spoken,
      `${spoken}.`,
      spoken.toUpperCase(),
      spoken.replace(' ', ', '),
      `Okay, ${spoken}.`,
    ];
    for (const variant of variants) assert.deepEqual(findCommands(variant), [command], variant);
  }
});

test('the fuzzy list maps mishearings to the right command', () => {
  const heard = {
    Dustak: 'dastak',
    'Das tak done.': 'dastak_done',
    'Dus tak confirm': 'dastak_confirm',
    'Dust tak skip.': 'dastak_skip',
    'Dasthak cancel': 'dastak_cancel',
    'Dastag new house': 'dastak_new_house',
    'दस्तक': 'dastak',
    'Dastak re-visit.': 'dastak_revisit',
    'dastak re visit': 'dastak_revisit',
    'dastak revisits': 'dastak_revisit',
    'Dastak revisited.': 'dastak_revisit',
    'Dastak newhouse': 'dastak_new_house',
    'Dastak conform': 'dastak_confirm',
    'Dastak cancelled.': 'dastak_cancel',
    'The stuck.': 'dastak',
    'Dust duck done': 'dastak_done',
    'Okay, the stuck confirm.': 'dastak_confirm',
  };
  for (const [text, command] of Object.entries(heard)) {
    assert.deepEqual(findCommands(text), [command], text);
  }
});

test('mishearings that are ordinary English count only on their own', () => {
  for (const sentence of [
    'He was in the stuck lift for an hour',
    'The stuck door would not open',
    'Is that a dust duck on the shelf?',
    'We cleaned off the dust, duck under the beam',
  ]) {
    assert.deepEqual(findCommands(sentence), [], sentence);
  }
});

// Lines from the scripts in specs/smc-scenarios.md, and the four given examples.
const HOUSEHOLD = [
  "Please don't skip the second dose",
  'We moved to a new house last year',
  'Can you confirm her name?',
  'Okay, thank you, we are done',
  "Namaste, I'm here for the malaria prevention campaign. Who lives here?",
  'Suresh, my wife Lakshmi, and our son Arjun. He is 18 months.',
  'Is Arjun well today? Any fever?',
  "No, he's fine.",
  'My husband Mohan, me (Rekha) and our baby Diya, 8 months.',
  'Kumar, my wife Sunita and our daughter Pooja, 30 months.',
  "She's healthy. We don't want to give her medicine. People say it makes children sick.",
  'Can you tell me more about the worry?',
  "My neighbour's child vomited.",
  "If you change your mind, tell me at the next visit or ask at the health centre.",
  "We don't want the medicine.",
  'Okay.',
  'Relatives told us it is harmful.',
  "My son Venkat is at work. I look after Kavya. Her mother Anitha is also at work.",
  "Your name please, as you'll be giving the medicine?",
  "Ganesh is at work. I'm his aunt. I look after Tarun, who is 9 months.",
  'He has had a fever since yesterday.',
  'Meera has a fever and is not eating.',
  'Please take her to the clinic.',
  'Let him rest 10 minutes.',
  "Karthik is at his grandparents' house for the week.",
  'Joseph, my wife Mary, Anna who is 2 months, Tom who is 10 months, Sara who is 4 years and Ben who is 6 years.',
  'The Fernandes family is away today. Mr Fernandes is the head.',
  'No, the Raos live next door.',
  'Is this the same house? The new one is done, cancel the old one.',
  'Same. New. Done. Skip. Confirm. Cancel. Revisit.',
];

test('30 household sentences produce zero commands and are kept as spoken', () => {
  assert.equal(HOUSEHOLD.length, 30);
  for (const sentence of HOUSEHOLD) {
    assert.deepEqual(findCommands(sentence), [], sentence);
    assert.equal(stripCommands(sentence), sentence);
  }
});

test('command words are stripped and everything around them is kept', () => {
  assert.equal(stripCommands('Okay, Dastak confirm'), 'Okay,');
  assert.equal(stripCommands('Dastak.'), '');
  assert.equal(stripCommands('Keep the blister pack. Dastak done.'), 'Keep the blister pack.');
  assert.equal(
    stripCommands('Dastak skip. Nobody home. The head is Fernandes.'),
    'Nobody home. The head is Fernandes.',
  );
  assert.equal(stripCommands('Wrong door, dastak cancel, sorry.'), 'Wrong door, sorry.');
});

test('words and commands come out in the order they were spoken', () => {
  assert.deepEqual(parseSegment('All given. Dastak done. Dastak. Who lives here?'), [
    { text: 'All given.' },
    { command: 'dastak_done' },
    { command: 'dastak' },
    { text: 'Who lives here?' },
  ]);
});

/** Every way a partial transcript of `sentence` can arrive: word by word, and cut mid-word. */
const prefixes = (sentence) => {
  const out = [];
  for (let end = 1; end <= sentence.length; end++) out.push(sentence.slice(0, end));
  return out;
};

test('no partial of the 30 household sentences is ever a command, settled or not', () => {
  for (const sentence of HOUSEHOLD) {
    for (const partial of prefixes(sentence)) {
      assert.equal(settledCommands(partial, false), 0, partial);
      assert.equal(settledCommands(partial, true), 0, partial);
    }
  }
});

test('a command with its ending can be acted on from a partial', () => {
  assert.equal(settledCommands('Dastak done', false), 1);
  assert.equal(settledCommands('Keep the pack. Dastak skip', false), 1);
  assert.equal(settledCommands('Dastak new house', false), 1);
  assert.equal(settledCommands('Dastak done. Dastak confirm', false), 2);
});

test('a bare "Dastak" in a partial waits: it could still become a longer command', () => {
  for (const partial of ['Dastak', 'Dastak d', 'Dastak re', 'Dastak new', 'Dastak, namaste']) {
    assert.equal(settledCommands(partial, false), 0, partial);
  }
  assert.equal(settledCommands('Dastak', true), 1, 'settled');
  assert.equal(settledCommands('Dastak. Namaste, who', false), 1, 'two more words');
  assert.equal(settledCommands('Dastak done. Dastak', false), 1, 'only the final one');
});

test('a risky mishearing in a partial waits for the commit', () => {
  assert.equal(settledCommands('the stuck', true), 0);
  assert.equal(settledCommands('okay dust duck', true), 0);
  assert.deepEqual(findCommands('okay dust duck'), ['dastak']);
});

test('partsAfter drops what was already acted on', () => {
  const parts = parseSegment('All given. Dastak done. Who lives here? Dastak skip. Bye.');
  assert.deepEqual(partsAfter(parts, 0), parts);
  assert.deepEqual(partsAfter(parts, 1), [{ text: 'Who lives here?' }, { command: 'dastak_skip' }, { text: 'Bye.' }]);
  assert.deepEqual(partsAfter(parts, 2), [{ text: 'Bye.' }]);
  assert.deepEqual(partsAfter(parts, 5), [{ text: 'Bye.' }], 'fewer commands than acted on');
  assert.deepEqual(partsAfter([{ text: 'No command.' }], 1), [{ text: 'No command.' }]);
});
