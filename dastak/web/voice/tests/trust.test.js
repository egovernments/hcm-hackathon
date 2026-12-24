import assert from 'node:assert/strict';
import { test } from 'node:test';

import { MIN_LOGPROB, confident, trustCommitted, trustUncommitted, wordCount } from '../trust.js';

const words = (text, logprob) => text.split(' ').map((word) => ({ text: word, logprob }));

test('words are counted, punctuation is not', () => {
  assert.equal(wordCount('Fever.'), 1);
  assert.equal(wordCount('No, fever.'), 2);
  assert.equal(wordCount(' … '), 0);
  assert.equal(wordCount('SPAQ 2 pack'), 3);
});

test('a lone key word is kept only when confidently heard', () => {
  assert.equal(trustCommitted('Fever.', words('Fever.', -0.5)), true);
  assert.equal(trustCommitted('Fever.', words('Fever.', MIN_LOGPROB - 0.5)), false);
  assert.equal(trustCommitted('SPAQ', undefined), false, 'no scores');
  assert.equal(trustCommitted('Dose.', [{ text: 'Dose.' }]), false, 'a word without a score');
  assert.equal(trustCommitted('No fever.', [...words('No', -0.3), ...words('fever.', -3)]), false, 'one weak word');
});

test('a sentence is kept whatever its scores: noise does not make sentences', () => {
  const sentence = 'He has had a fever since yesterday.';
  assert.equal(trustCommitted(sentence, words(sentence, -2)), true);
  assert.equal(trustCommitted(sentence, undefined), true);
});

test('confident needs every word scored', () => {
  assert.equal(confident(undefined), false);
  assert.equal(confident([]), false);
  assert.equal(confident(words('a b', -0.2)), true);
});

test('left-over words from a dropped line are kept only as a stretch of speech', () => {
  assert.equal(trustUncommitted('Fever.'), false);
  assert.equal(trustUncommitted('SPAQ dose'), false);
  assert.equal(trustUncommitted('Arjun is 18 months'), true);
});
