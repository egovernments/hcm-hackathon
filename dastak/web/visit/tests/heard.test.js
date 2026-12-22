import assert from 'node:assert/strict';
import { test } from 'node:test';

import { headNameFromReply, headNameIn, reasonIn } from '../heard.js';

test('the skip reason comes from what was said', () => {
  for (const words of ['Nobody home.', 'No one is at home', 'The door is locked.', 'They are away today']) {
    assert.equal(reasonIn(words), 'closed', words);
  }
  for (const words of ['We don’t want it.', 'They refused.', 'Not interested, go away.']) {
    assert.equal(reasonIn(words), 'refused', words);
  }
  assert.equal(reasonIn('Namaste, who lives here?'), null);
});

test("the head of household's name is found only when it is clearly given", () => {
  const named = {
    'The Fernandes family is away today. Mr Fernandes is the head.': 'Fernandes',
    'Nobody home. The head is Fernandes.': 'Fernandes',
    'Head of the household is Ramesh Kumar.': 'Ramesh Kumar',
    'Suresh is the head.': 'Suresh',
    'Mrs. Rao is not in.': 'Rao',
    'The head is सुरेश.': 'सुरेश',
    'Is the head of the house in?': '',
    'He is the head of the house.': '',
    'The head of the house is at work.': '',
    'Who is the head? Nobody home.': '',
  };
  for (const [words, name] of Object.entries(named)) assert.equal(headNameIn(words), name, words);
});

test('a reply to the name question', () => {
  assert.equal(headNameFromReply('Fernandes.'), 'Fernandes');
  assert.equal(headNameFromReply("It's Mr Kumar."), 'Kumar');
  assert.equal(headNameFromReply('The name is Padma'), 'Padma');
  assert.equal(headNameFromReply('The head is Venkat.'), 'Venkat');
  assert.equal(headNameFromReply('I don’t know.'), '');
});
