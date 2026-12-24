import assert from 'node:assert/strict';
import { test } from 'node:test';

import { campaignFacts } from './campaign';
import { FLAG_CODES, loadSupervisorConfig } from './config';
import { ruleList, SOURCE_UNKNOWN } from './rules';

const config = loadSupervisorConfig();
const bands = campaignFacts().ageBands;
const byCode = (list = ruleList(config, bands)) => new Map(list.map((r) => [r.code, r]));

test('every configured rule is listed, critical first, with a source and no unfilled threshold', () => {
  const list = ruleList(config, bands);
  assert.equal(list.length, FLAG_CODES.length);
  assert.deepEqual(list.slice(0, 3).map((r) => r.severity), ['critical', 'critical', 'critical']);
  for (const rule of list) {
    assert.notEqual(rule.source, SOURCE_UNKNOWN, rule.code);
    assert.doesNotMatch(`${rule.trigger} ${rule.source}`, /[{}]/, rule.code);
  }
  assert.match(byCode(list).get('wrong_pack')!.source, /SPAQ 1 3-11 months, SPAQ 2 12-59 months/);
});

test('thresholds come from config, and a rule with no source says so', () => {
  const changed = structuredClone(config);
  changed.rules.short_visit.minMinutes = 3;
  changed.rules.poor_gps.maxAccuracyM = 55;
  changed.rules.poor_gps.severity = 'critical';
  delete changed.rules.visits_too_close.source;
  const rules = byCode(ruleList(changed, bands));
  assert.equal(rules.get('short_visit')!.trigger, 'Visit under 3 min');
  assert.equal(rules.get('poor_gps')!.trigger, 'GPS worse than 55 m');
  assert.equal(rules.get('poor_gps')!.severity, 'critical');
  assert.equal(rules.get('visits_too_close')!.source, SOURCE_UNKNOWN);
});
