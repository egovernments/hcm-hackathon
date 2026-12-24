/** Writes one real row to the test log when EVIDENCE_URL is set. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

import { buildPayload } from '../payload.js';
import { CONFIG_PATH, postRun } from '../save.js';

// The server's own .env reader; `npm test` compiles it first.
const { loadDotEnv } = createRequire(import.meta.url)('../../../dist/server/hcm/env.js');
loadDotEnv();
const url = process.env.EVIDENCE_URL?.trim();

/** A 1×1 grey JPEG. */
const PHOTO =
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=';

test(
  'live: the evidence logger accepts a run with one photo',
  { skip: url ? false : 'EVIDENCE_URL is not set', timeout: 150_000 },
  async () => {
    const payload = buildPayload({
      kind: 'server',
      who: { tester: 'automated test', phone: `node ${process.version}`, testId: 'UNIT' },
      summary: 'live test of the evidence client, safe to delete',
      photos: [PHOTO],
    });
    const result = await postRun(payload, {
      fetch: (address, init) =>
        address === CONFIG_PATH ? Promise.resolve(Response.json({ url })) : fetch(address, init),
    });
    assert.equal(result.ok, true, result.error);
    assert.match(result.folder, /^https:\/\//);
  },
);
