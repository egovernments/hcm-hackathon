import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CONFIG_PATH, postRun, saveRun } from '../save.js';

const URL = 'https://script.example/exec';
const FOLDER = 'https://drive.example/folder';
const payload = { kind: 'camera', testId: 'C1', tester: 't', phone: 'p', summary: 's', photos: ['AAAA'] };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

/** A fetch that answers the config request itself and hands each POST to the next reply. */
function mockFetch(replies, url = URL) {
  const posts = [];
  const fetch = async (address, init) => {
    if (address === CONFIG_PATH) return json({ url });
    posts.push({ address, init });
    const reply = replies.shift();
    if (reply instanceof Error) throw reply;
    return reply;
  };
  return { fetch, posts };
}

/** Just enough DOM for one status line. */
function fakeContainer() {
  const element = () => ({
    children: [],
    ownerDocument: document,
    prepend(child) {
      this.children.unshift(child);
    },
    replaceChildren(...children) {
      this.children = children;
    },
    get text() {
      return this.children.map((c) => (typeof c === 'string' ? c : (c.textContent ?? c.text))).join('');
    },
  });
  const document = { createElement: element };
  return element();
}

test('posts JSON as text/plain and returns the folder', async () => {
  const { fetch, posts } = mockFetch([json({ ok: true, folder: FOLDER })]);
  assert.deepEqual(await postRun(payload, { fetch }), { ok: true, folder: FOLDER });
  assert.equal(posts[0].address, URL);
  assert.equal(posts[0].init.method, 'POST');
  assert.match(posts[0].init.headers['Content-Type'], /^text\/plain/);
  assert.deepEqual(JSON.parse(posts[0].init.body), payload);
});

test('says why a run was not saved', async () => {
  const cases = [
    [mockFetch([], null), /no EVIDENCE_URL/],
    [mockFetch([new TypeError('offline')]), /reach the evidence logger/],
    [mockFetch([json({ ok: false, error: 'quota' })]), /quota/],
    [mockFetch([new Response('<html>Sign in</html>')]), /did not confirm \(HTTP 200\)/],
    [{ fetch: async () => Promise.reject(new TypeError('offline')) }, /reach the server/],
  ];
  for (const [mock, expected] of cases) {
    const result = await postRun(payload, { fetch: mock.fetch });
    assert.equal(result.ok, false);
    assert.match(result.error, expected);
  }
});

test('keeps a failed run and resends the same payload on retry', async () => {
  const { fetch, posts } = mockFetch([new TypeError('offline'), json({ ok: true, folder: FOLDER })]);
  const container = fakeContainer();

  const first = await saveRun(payload, container, { fetch });
  assert.equal(first.ok, false);
  const row = container.children[0];
  assert.match(row.text, /C1, .*: Not saved\. Could not reach the evidence logger\./);

  const button = row.children.at(-1);
  assert.equal(button.textContent, 'Try saving again');
  button.onclick();
  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.equal(posts.length, 2);
  assert.equal(posts[1].init.body, posts[0].init.body);
  assert.match(row.text, /: Saved\. Open the folder/);
  assert.equal(row.children.at(-1).href, FOLDER);
  assert.equal(container.children.length, 1);
});

test('does not turn a reply that is not a web address into a link', async () => {
  const { fetch } = mockFetch([json({ ok: true, folder: 'javascript:alert(1)' })]);
  const container = fakeContainer();
  await saveRun(payload, container, { fetch });
  assert.equal(container.children[0].children.at(-1).href, undefined);
});
