import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';

import { HcmError, type HcmClient } from './hcm';
import { createApp, mintToken } from './index';

const client = (getToken: () => Promise<unknown>) => ({ getToken }) as unknown as HcmClient;

test('the token log does not name the HCM user', async (t) => {
  const log = t.mock.method(console, 'log', () => undefined);
  await mintToken(client(async () => ({ userInfo: { userName: 'asha.devi' } })));
  assert.deepEqual(log.mock.calls.map((c) => c.arguments), [['hcm token: ready']]);
});

test("a failed login logs step, status and code, not HCM's text", async (t) => {
  const log = t.mock.method(console, 'error', () => undefined);
  await mintToken(
    client(async () => {
      throw new HcmError('login: HTTP 400 — Invalid login for asha.devi', 'login', 400);
    }),
  );
  assert.deepEqual(log.mock.calls.map((c) => c.arguments), [
    ['hcm token:', 'step=login status=400 code=none'],
  ]);
});

test('invalid JSON gets a generic 400, and no part of the body is answered or logged', async (t) => {
  const error = t.mock.method(console, 'error', () => undefined);
  const log = t.mock.method(console, 'log', () => undefined);
  const server = createApp().listen(0);
  t.after(() => server.close());
  const { port } = server.address() as AddressInfo;

  for (const path of ['/api/visit/skip', '/api/asha-devi']) {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"headName": Asha}',
    });
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: 'request body is not valid JSON' });
  }

  const format = 'request rejected: route=%s status=400 code=INVALID_JSON';
  assert.deepEqual(error.mock.calls.map((c) => c.arguments), [
    [format, '/api/visit/skip'],
    [format, 'other'],
  ]);
  assert.equal(log.mock.callCount(), 0);
});
