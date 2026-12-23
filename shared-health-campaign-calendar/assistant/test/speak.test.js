import test from 'node:test';
import assert from 'node:assert/strict';
import { bestGuess } from '../public/parts/heard.js';
import { forTheEar, languageOf, parts, pickVoice, saidParts } from '../public/parts/speak.js';

const voice = (name, lang, localService = true) => ({ name, lang, localService });

test('the most natural voice comes first, in the right language', () => {
  const chrome = [voice('Microsoft David - English (United States)', 'en-US'), voice('Microsoft Zira - English (United States)', 'en-US'), voice('Google US English', 'en-US', false), voice('Google UK English Female', 'en-GB', false), voice('Google français', 'fr-FR', false)];
  assert.equal(pickVoice(chrome, 'en', 'en-IN')[0].name, 'Google UK English Female');
  assert.equal(pickVoice(chrome, 'fr')[0].name, 'Google français');
  assert.equal(pickVoice([...chrome, voice('Microsoft Neerja Online (Natural) - English (India)', 'en-IN', false)], 'en', 'en-IN')[0].lang, 'en-IN');
  assert.deepEqual(pickVoice(chrome, 'sw'), []);
});
test('the language comes from the answer, not from the menu', () => {
  assert.equal(languageOf('Il y a 2 campagnes au Mozambique, toutes deux dans la province de Gaza.', 'en-IN'), 'fr');
  assert.equal(languageOf('Há 2 campanhas em Moçambique, todas na província de Gaza.', 'en-IN'), 'pt');
  assert.equal(languageOf('Kanam mein 3 clashes hain, 15 se 21 January ke beech.', 'en-IN'), 'hi');
  assert.equal(languageOf('कनाम में 3 क्लैश हैं।', 'en-IN'), 'hi');
  assert.equal(languageOf('There are 3 clashes in Kanam.', 'fr-FR'), 'en');
});
test('a year is said once, and long answers are read in short parts', () => {
  assert.equal(forTheEar('From 15 January 2027 to 21 January 2027. Free from 1 February 2028.'), 'From 15 January 2027 to 21 January. Free from 1 February 2028.');
  assert.deepEqual(parts('No, it is not free. The nearest days are 6 to 10 January.'), ['No, it is not free.', 'The nearest days are 6 to 10 January.']);
});

test('of the guesses at what was said, the one with a real name of the calendar is taken', () => {
  const names = ['Kanam', 'Chibuto', 'Jos North'];
  assert.equal(bestGuess(['any clashes in column', 'any clashes in canam', 'Any clashes in Kanam?'], names), 'Any clashes in Kanam?');
  assert.equal(bestGuess(['is jose north free', 'is jos north free'], names), 'is jos north free');
  assert.equal(bestGuess(['what is a clash', 'what is a class'], names), 'what is a clash');
  assert.equal(bestGuess(['kanamycin'], names), 'kanamycin');
  assert.equal(bestGuess([], names), '');
});

test('each part and word said is found at its own place in the text shown', () => {
  const text = 'From 1 February 2027 to 5 February 2027. 2 campaigns overlap in Malaria week, in all.\nLook first.';
  const all = saidParts(text);
  assert.deepEqual(all.map((p) => text.slice(p.from, p.to)), ['From 1 February 2027 to 5 February 2027.', '2 campaigns overlap in Malaria week, in all.', 'Look first.']);
  for (const p of all) for (const w of p.words) assert.equal(text.slice(w.from, w.to), p.said.slice(w.said, w.said + w.to - w.from));
  assert.deepEqual(saidParts('Malaria in Moma.')[0].words.map((w) => w.from), [0, 8, 11]);
  assert.equal(saidParts('यहाँ 2 अभियान हैं। पहला देखें।').length, 2);
});
