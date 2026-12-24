import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';

import type { Request, Response } from 'express';

import { loadDotEnv } from '../hcm/env';
import { CONFIG_ROOT } from '../paths';
import {
  TOKEN_URL,
  createVoiceConfigHandler,
  createVoiceTokenHandler,
  soundsFrom,
  voiceConfigHandler,
  voiceTokenHandler,
} from './route';

const SECRET = 'sk_test_do_not_leak';
const glossaryPath = path.join(CONFIG_ROOT, 'speech-glossary.json');

async function call(handler: (req: Request, res: Response) => Promise<void>) {
  const out = { status: 0, body: {} as Record<string, unknown>, headers: {} as Record<string, string> };
  const res = {
    set(name: string, value: string) {
      out.headers[name] = value;
      return res;
    },
    status(code: number) {
      out.status = code;
      return res;
    },
    json(body: Record<string, unknown>) {
      out.body = body;
      return res;
    },
  };
  const logged: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => void logged.push(args.map(String).join(' '));
  try {
    await handler({} as Request, res as unknown as Response);
  } finally {
    console.error = original;
  }
  return { ...out, logged: logged.join('\n') };
}

const handlerWith = (fetchImpl: typeof fetch, key: string | undefined = SECRET) =>
  createVoiceTokenHandler({ apiKey: () => key, fetch: fetchImpl, glossaryPath });

test('returns the token and the key terms, and is never cached', async () => {
  let seen: { url: string; init: RequestInit | undefined } | undefined;
  const result = await call(
    handlerWith(async (url, init) => {
      seen = { url: String(url), init };
      return new Response(JSON.stringify({ token: 'sutkn_abc' }), { status: 200 });
    }),
  );
  assert.equal(result.status, 200);
  assert.equal(result.body.token, 'sutkn_abc');
  assert.equal(result.headers['Cache-Control'], 'no-store');
  assert.equal(seen?.url, TOKEN_URL);
  assert.equal(seen?.init?.method, 'POST');
  assert.deepEqual(seen?.init?.headers, { 'xi-api-key': SECRET });
  const terms = result.body.keyTerms as string[];
  for (const term of ['Dastak', 'Dastak done', 'Dastak new house', 'Dastak cancel']) {
    assert.ok(terms.includes(term), term);
  }
  // Biasing towards visit words makes the recogniser hear them in silence.
  for (const term of ['SPAQ', 'dose', 'months', 'fever']) {
    assert.ok(!terms.includes(term), term);
  }
  // ElevenLabs realtime limits.
  assert.ok(terms.length <= 100);
  assert.ok(terms.join('').length <= 1000);
});

test('says plainly when the key is not set', async () => {
  const handler = createVoiceTokenHandler({ apiKey: () => undefined, fetch, glossaryPath });
  const result = await call(handler);
  assert.equal(result.status, 503);
  assert.match(String(result.body.error), /ELEVENLABS_API_KEY is not set/);
});

test('no error path puts the key in the response or the log', async () => {
  const failures: (typeof fetch)[] = [
    async () => new Response(`bad key ${SECRET}`, { status: 401 }),
    async () => {
      throw new TypeError(`invalid header value ${SECRET}`);
    },
    async () => new Response('{}', { status: 200 }),
    async () => new Response(SECRET, { status: 200 }),
  ];
  for (const failure of failures) {
    const result = await call(handlerWith(failure));
    assert.equal(result.status, 502);
    assert.ok(result.body.error);
    assert.ok(!JSON.stringify(result.body).includes(SECRET));
    assert.ok(!result.logged.includes(SECRET));
  }
});

loadDotEnv();

test(
  'live: the token route returns a token',
  { skip: process.env.ELEVENLABS_API_KEY ? false : 'ELEVENLABS_API_KEY is not set' },
  async () => {
    const result = await call(voiceTokenHandler);
    assert.equal(result.status, 200, String(result.body.error));
    assert.equal(typeof result.body.token, 'string');
    assert.ok((result.body.token as string).length > 0);
  },
);

function configured(handler: (req: Request, res: Response) => void) {
  let body: unknown;
  handler({} as Request, { json: (value: unknown) => (body = value) } as unknown as Response);
  return body;
}

const ALL_ON = { enabled: true, processing: true, saved: true, failed: true };
const NONE = { enabled: false, processing: false, saved: false, failed: false };

test("the shipped tenant's lines are spoken in Indian English, with every sound on", () => {
  assert.deepEqual(configured(voiceConfigHandler), { lang: 'en-IN', sounds: ALL_ON });
});

test('a tenant with no speech voice, or no config, gets the default voice and no sounds', (t) => {
  t.mock.method(console, 'error', () => {});
  assert.deepEqual(configured(createVoiceConfigHandler(() => ({}))), { lang: null, sounds: NONE });
  const broken = createVoiceConfigHandler(() => {
    throw new Error('no file');
  });
  assert.deepEqual(configured(broken), { lang: null, sounds: NONE });
});

test('sounds: enabled must be true; then each is on unless turned off alone', () => {
  assert.deepEqual(soundsFrom(undefined), NONE);
  assert.deepEqual(soundsFrom({ enabled: false, processing: true }), NONE);
  assert.deepEqual(soundsFrom({ enabled: 'yes' }), NONE);
  assert.deepEqual(soundsFrom({ enabled: true }), ALL_ON);
  assert.deepEqual(soundsFrom({ enabled: true, processing: false }), { ...ALL_ON, processing: false });
  assert.deepEqual(soundsFrom({ enabled: true, saved: false }), { ...ALL_ON, saved: false });
  assert.deepEqual(soundsFrom({ enabled: true, failed: false }), { ...ALL_ON, failed: false });
  const handler = createVoiceConfigHandler(() => ({ sounds: { enabled: true, failed: false } }));
  assert.deepEqual(configured(handler), { lang: null, sounds: { ...ALL_ON, failed: false } });
});
