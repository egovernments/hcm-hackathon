/** The shared tenant loader in `config/index.ts`. */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  applyLiveOverlay,
  clearTenantConfigCache,
  currentTenantId,
  DEFAULT_TENANT_ID,
  loadTenantConfig,
  quantityDue,
  type QuantityRule,
} from '../config';

test('TENANT picks the tenant, else the default', () => {
  delete process.env.TENANT;
  assert.equal(currentTenantId(), DEFAULT_TENANT_ID);
  process.env.TENANT = 'other';
  assert.equal(currentTenantId(), 'other');
  delete process.env.TENANT;
});

test('loads a tenant once, until the cache is cleared', () => {
  const first = loadTenantConfig('kb');
  assert.equal(first.tenantId, 'kb');
  assert.equal(loadTenantConfig('kb'), first);
  clearTenantConfigCache();
  assert.notEqual(loadTenantConfig('kb'), first);
});

test('an unknown tenant fails loudly', () => {
  assert.throws(() => loadTenantConfig('nowhere'), /no tenant config for "nowhere"/);
});

test('live values replace whole keys; null and undefined keep the file', () => {
  const base = loadTenantConfig('kb');
  const merged = applyLiveOverlay(base, {
    projectId: 'live-project',
    products: [],
    duplicateRadiusM: undefined,
    referral: null as never,
  });
  assert.equal(merged.projectId, 'live-project');
  assert.deepEqual(merged.products, []);
  assert.equal(merged.duplicateRadiusM, base.duplicateRadiusM);
  assert.equal(merged.referral, base.referral);
  assert.notEqual(base.projectId, 'live-project');
});

test('units due follow the rounding and the limits', () => {
  const rule: QuantityRule = { kind: 'per_members', membersPerUnit: 2, unitsPer: 1, rounding: 'up', min: 1, max: 3 };
  assert.equal(quantityDue(rule, 5), 3);
  assert.equal(quantityDue(rule, 3), 2);
  assert.equal(quantityDue({ ...rule, rounding: 'down' }, 3), 1);
  assert.equal(quantityDue({ ...rule, rounding: 'nearest' }, 5), 3);
  assert.equal(quantityDue(rule, 0), 1);
  assert.equal(quantityDue(rule, 20), 3);
  assert.equal(quantityDue({ ...rule, max: null }, 20), 10);
  assert.equal(quantityDue({ ...rule, kind: 'fixed', unitsPer: 2 }, 20), 2);
});
