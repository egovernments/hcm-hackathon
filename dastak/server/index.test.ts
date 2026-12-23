import assert from 'node:assert/strict';
import { test } from 'node:test';

import { HcmError, type HcmClient } from './hcm';
import { mintToken } from './index';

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
