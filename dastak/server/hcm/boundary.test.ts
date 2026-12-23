import assert from 'node:assert/strict';
import { test } from 'node:test';

import { loadTenantConfig } from '../../config';
import { tenantBoundaryCode } from './boundary';

test("reads boundaryCode from the named tenant's config", () => {
  const file = loadTenantConfig('kb') as unknown as { boundaryCode: string };
  assert.ok(file.boundaryCode);
  assert.equal(tenantBoundaryCode('kb'), file.boundaryCode);
  assert.equal(tenantBoundaryCode(), file.boundaryCode);
});

test('an unknown tenant is an error, not an unscoped search', () => {
  assert.throws(() => tenantBoundaryCode('nowhere'), /no tenant config for "nowhere"/);
});
