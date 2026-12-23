import assert from 'node:assert/strict';
import { test } from 'node:test';

import { analyseLogDetail } from './log';

test('never repeats the message, only status and a code', () => {
  const err = Object.assign(new Error('transcript: Asha Devi has fever'), { status: 529, type: 'overloaded_error' });
  assert.equal(analyseLogDetail(err), 'analyse: status=529 code=overloaded_error');
});

test('prefers errorCode, then type, then code, then the class name', () => {
  assert.equal(analyseLogDetail({ errorCode: 'A', type: 'B', code: 'C' }), 'analyse: status=none code=A');
  assert.equal(analyseLogDetail({ type: null, code: 'C' }), 'analyse: status=none code=C');
  assert.equal(analyseLogDetail(new TypeError('x')), 'analyse: status=none code=TypeError');
});

test('a missing key is named, and nothing at all is unknown', () => {
  const missing = new Error('ANTHROPIC_API_KEY is not set');
  assert.equal(analyseLogDetail(missing), 'analyse: status=none code=MISSING_API_KEY');
  assert.equal(analyseLogDetail(undefined), 'analyse: status=none code=unknown');
});
