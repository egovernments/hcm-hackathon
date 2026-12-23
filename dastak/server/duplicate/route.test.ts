import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Request, Response } from 'express';

import { HcmError } from '../hcm';
import * as duplicate from './index';
import { duplicateCheckHandler } from './route';

async function call(body: unknown) {
  const out = { status: 0, body: {} as Record<string, unknown> };
  const res = {
    status(code: number) {
      out.status = code;
      return res;
    },
    json(json: Record<string, unknown>) {
      out.body = json;
      return res;
    },
  };
  await duplicateCheckHandler({ body } as Request, res as unknown as Response);
  return out;
}

test('a body without a usable position is told to go ahead, with 200', async () => {
  const spoken = duplicate.duplicateLines().noLocation;
  for (const body of [undefined, 'x', {}, { lat: 1 }, { lat: '1', lng: 2 }, { lat: NaN, lng: 2 }]) {
    assert.deepEqual(await call(body), { status: 200, body: { status: 'clear', spoken } });
  }
});

test('passes a parsed request on: accuracy defaults to 0, unknown keys are dropped', async (t) => {
  const answer = { status: 'clear' as const, spoken: 'ok' };
  const check = t.mock.method(duplicate, 'checkDuplicate', async () => answer);
  const result = await call({ lat: 1, lng: 2, accuracyM: 'bad', extra: true });
  assert.deepEqual(result, { status: 200, body: answer });
  assert.deepEqual(check.mock.calls[0]!.arguments[0], { lat: 1, lng: 2, accuracyM: 0 });
});

test('a failed check still says go ahead, and logs step, status and code only', async (t) => {
  t.mock.method(duplicate, 'checkDuplicate', async () => {
    throw new HcmError('search: HTTP 500 — Asha Devi 9999999999', 'search household', 500, 'BOOM');
  });
  const log = t.mock.method(console, 'error', () => undefined);
  const result = await call({ lat: 1, lng: 2 });
  assert.deepEqual(result, {
    status: 200,
    body: { status: 'clear', spoken: duplicate.duplicateLines().couldNotCheck },
  });
  assert.deepEqual(log.mock.calls.map((c) => c.arguments), [
    ['duplicate check failed:', 'step=search household status=500 code=BOOM'],
  ]);
});
