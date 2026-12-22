import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';

import { createApp } from '../index';

async function ask(value: string | undefined) {
  const before = process.env.EVIDENCE_URL;
  if (value === undefined) delete process.env.EVIDENCE_URL;
  else process.env.EVIDENCE_URL = value;
  const server = createApp().listen(0, '127.0.0.1');
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const { port } = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}/api/evidence/config`);
    return {
      status: response.status,
      cache: response.headers.get('cache-control'),
      body: await response.json(),
    };
  } finally {
    server.close();
    if (before === undefined) delete process.env.EVIDENCE_URL;
    else process.env.EVIDENCE_URL = before;
  }
}

test('returns EVIDENCE_URL and nothing else', async () => {
  const answer = await ask('https://script.example/exec');
  assert.equal(answer.status, 200);
  assert.equal(answer.cache, 'no-store');
  assert.deepEqual(answer.body, { url: 'https://script.example/exec' });
});

test('returns null when EVIDENCE_URL is unset or blank', async () => {
  assert.deepEqual((await ask(undefined)).body, { url: null });
  assert.deepEqual((await ask('  ')).body, { url: null });
});
