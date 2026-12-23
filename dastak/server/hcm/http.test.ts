/** Per-call timeouts and the shared deadline, without a network. */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  callTimeoutMs,
  hcmPost,
  SEARCH_TIMEOUT_MS,
  withDeadline,
  WRITE_TIMEOUT_MS,
} from './http';

test('a create and a search each get their own timeout', () => {
  assert.equal(callTimeoutMs('/household/member/v1/_create'), WRITE_TIMEOUT_MS);
  assert.equal(callTimeoutMs('/household/v1/_search'), SEARCH_TIMEOUT_MS);
  assert.equal(callTimeoutMs('/household/v1/_search', 1234), 1234);
});

test('a deadline cuts a call to the time left', async () => {
  await withDeadline(5000, async () => {
    const left = callTimeoutMs('/household/v1/_create');
    assert.ok(left <= 5000 && left > 4000, `got ${left}`);
  });
});

test('a write that hangs is abandoned at the deadline, not left running', async (t) => {
  process.env.HCM_URL = 'http://hcm.invalid';
  t.after(() => delete process.env.HCM_URL);
  // A fetch that answers only when it is aborted, like the stuck member write.
  t.mock.method(globalThis, 'fetch', (_url: unknown, init: RequestInit) =>
    new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
    }),
  );

  const started = Date.now();
  await assert.rejects(
    withDeadline(100, () => hcmPost('/household/member/v1/_create', {}, 'add household member')),
    /add household member: hcm\.invalid timed out/,
  );
  assert.ok(Date.now() - started < 2000);
});

test('once the deadline has passed, nothing more is sent', async (t) => {
  process.env.HCM_URL = 'http://hcm.invalid';
  t.after(() => delete process.env.HCM_URL);
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('{}'));

  await assert.rejects(
    withDeadline(0, async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return hcmPost('/project/task/v1/_create', {}, 'create task');
    }),
    /create task: .* timed out \(no time left\)/,
  );
  assert.equal(fetch.mock.callCount(), 0);
});
