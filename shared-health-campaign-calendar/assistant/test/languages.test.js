import test from 'node:test';
import assert from 'node:assert/strict';
import { wordsFor } from '../public/parts/words.js';
import * as more from '../public/parts/words-more.js';
import { languageIn } from '../public/parts/speak.js';
import { readMarks } from '../src/assistant/marks.js';

// Read from the file, because voice.js itself needs a browser.
const { readFileSync } = await import('node:fs');
const offered = [...readFileSync(new URL('../public/parts/voice.js', import.meta.url), 'utf8').matchAll(/\['([a-z]{2})-[A-Z]{2}', '/g)].map((m) => m[1]);

test('every language in the list changes the words on the screen', () => {
  assert.equal(offered.length, 7);
  const en = wordsFor('en');
  const same = (a, b, path = '') => Object.keys(a).filter((k) => !['lang', 'dates', 'dir'].includes(k)).forEach((k) => {
    assert.equal(typeof b[k], typeof a[k], `${path}${k}`);
    if (typeof a[k] === 'object') same(a[k], b[k], `${path}${k}.`);
    if (typeof a[k] === 'function') assert.equal(typeof b[k](2, 3), 'string', `${path}${k}`);
  });
  for (const lang of offered.filter((l) => l !== 'en')) {
    const w = wordsFor(`${lang}-XX`);
    assert.equal(w.lang, lang);
    assert.notEqual(w.hello, en.hello, lang);
    assert.notEqual(w.send, en.send, lang);
    same(en, w, `${lang}.`);
    if (more[lang]) same(en, more[lang], `${lang} (own words).`);
    assert.doesNotThrow(() => new Date().toLocaleDateString(w.dates));
  }
  assert.equal(wordsFor('ar').dir, 'rtl');
  assert.equal(wordsFor('hi').dir, 'ltr');
  assert.equal(wordsFor('xx').hello, en.hello);
});
test('the language of a question is named only when it is clear', () => {
  assert.equal(languageIn('Kampeni zipi zitafanyika Quelimane mwezi Machi 2027?'), 'Swahili');
  assert.equal(languageIn('bangalore me december me kaunse campaign chal rahe hain?'), 'Hindi in English letters');
  assert.equal(languageIn('मोमा में क्या चल रहा है?'), 'Hindi');
  assert.equal(languageIn('ما الحملات في بيمبا؟'), 'Arabic');
  assert.equal(languageIn('¿Cuándo hay días libres en Moma?'), 'Spanish');
  assert.equal(languageIn('Any overlaps in Moma?'), null);
  assert.equal(languageIn('What is running in Karnataka this month?'), null);
});
test('a mark inside a sentence leaves no broken words', () => {
  const m = readMarks('The calendar does not hold contacts, so [missed]. The two teams are WHO and Rotary.', new Map());
  assert.equal(m.text, 'The calendar does not hold contacts. The two teams are WHO and Rotary.');
  assert.equal(m.missed, true);
});
