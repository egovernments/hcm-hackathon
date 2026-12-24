/** What a failed HCM write leaves in the server log. */

import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';

import { getHcmClient, HcmError, resetHcmClient } from '../hcm';
import { createApp } from '../index';

const skip = { visitId: 'v-%s\r\nlog', lat: 1, lng: 2, reason: 'closed' };

for (const [name, thrown, logged] of [
  [
    'an HCM rejection',
    new HcmError('create task: HTTP 400 — Asha Devi', 'create task', 400, 'X'),
    'step=create task status=400 code=X',
  ],
  [
    'a failure with no HTTP status',
    new HcmError('create task: hcm.example Asha Devi', 'create task'),
    'step=create task status=none code=none',
  ],
  ['any other error', new TypeError('Asha Devi'), 'step=file-skip status=none code=TypeError'],
] as const) {
  test(`${name} logs step, status and code only`, async (t) => {
    process.env.DASTAK_HCM_CLIENT = 'fixture';
    resetHcmClient();
    t.mock.method(getHcmClient(), 'writeSkip', async () => {
      throw thrown;
    });
    const log = t.mock.method(console, 'error', () => undefined);
    const server = createApp().listen(0);
    t.after(() => server.close());
    const { port } = server.address() as AddressInfo;

    const res = await fetch(`http://127.0.0.1:${port}/api/visit/skip`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(skip),
    });

    assert.equal(res.status, 502);
    assert.deepEqual(log.mock.calls.map((c) => c.arguments), [
      ['skip %s could not be filed to HCM:', 'v-%slog', logged],
    ]);
  });
}
