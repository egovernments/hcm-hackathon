import assert from 'node:assert/strict';
import { test } from 'node:test';

import { HcmError } from './hcm';
import { errorLogDetail } from './log-detail';

test("an HCM error gives its own step, status and code, never its message", () => {
  const err = new HcmError('create task: HTTP 400 X — Asha Devi', 'create task', 400, 'X');
  assert.equal(errorLogDetail('other', err), 'step=create task status=400 code=X');
});

test('with no status, a timeout is told apart and no host is logged', () => {
  const timeout = new HcmError('login: hcm.example timed out', 'login');
  assert.equal(errorLogDetail('x', timeout), 'step=login status=none code=TIMEOUT');
  const refused = new HcmError('login: hcm.example ECONNREFUSED', 'login');
  assert.equal(errorLogDetail('x', refused), 'step=login status=none code=none');
});

test('any other error gives the caller step and a code or class name', () => {
  assert.equal(errorLogDetail('s', new TypeError('Asha Devi')), 'step=s status=none code=TypeError');
  const coded = Object.assign(new Error('Asha Devi'), { status: 503, code: 'ECONNRESET' });
  assert.equal(errorLogDetail('s', coded), 'step=s status=503 code=ECONNRESET');
  assert.equal(errorLogDetail('s', 'Asha Devi'), 'step=s status=none code=String');
  assert.equal(errorLogDetail('s', undefined), 'step=s status=none code=unknown');
});
