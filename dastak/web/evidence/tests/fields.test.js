import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { createFields, TEST_IDS } from '../fields.js';

const stored = new Map();
globalThis.localStorage = {
  getItem: (key) => stored.get(key) ?? null,
  setItem: (key, value) => stored.set(key, value),
};
beforeEach(() => stored.clear());

/** Just enough DOM: a select takes the value of one of its options only when set. */
function container() {
  const element = (tag) => ({ tag, style: {}, value: '', children: [], append(...c) { this.children.push(...c); } });
  const root = element('div');
  root.ownerDocument = { createElement: element };
  return root;
}
const control = (root, i) => root.children[i].children[1];

test('each page offers its own test numbers, starting at the first', () => {
  assert.deepEqual([TEST_IDS.camera.length, TEST_IDS.voice.length, TEST_IDS.server.length], [7, 8, 6]);
  const root = container();
  const fields = createFields(root, 'voice');
  assert.deepEqual(control(root, 2).children.map((o) => o.value), TEST_IDS.voice);
  assert.deepEqual(fields.read(), { tester: '', phone: '', testId: 'V1' });
});

test('name, phone and test number are remembered', () => {
  const first = container();
  const fields = createFields(first, 'camera');
  control(first, 0).value = 'Test Tester';
  control(first, 0).oninput();
  control(first, 1).value = 'Test Phone';
  control(first, 1).oninput();
  fields.setTestId('C3');
  const again = createFields(container(), 'camera').read();
  assert.deepEqual(again, { tester: 'Test Tester', phone: 'Test Phone', testId: 'C3' });
});

test('a page that is given its test number has no number field and stores none', () => {
  const root = container();
  const fields = createFields(root, { testId: 'D1' });
  assert.equal(root.children.length, 2);
  fields.setTestId('D2');
  assert.equal(fields.read().testId, 'D2');
  assert.equal(stored.size, 0);
});

test('works when the browser refuses storage', (t) => {
  const refuse = () => { throw new Error('private browsing'); };
  t.mock.method(globalThis.localStorage, 'getItem', refuse);
  t.mock.method(globalThis.localStorage, 'setItem', refuse);
  const root = container();
  const fields = createFields(root, 'server');
  control(root, 0).value = 'Test Tester';
  control(root, 0).oninput();
  assert.deepEqual(fields.read(), { tester: 'Test Tester', phone: '', testId: 'S1' });
});
