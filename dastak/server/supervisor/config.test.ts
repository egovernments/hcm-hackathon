import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  FLAG_CODES,
  fillWords,
  loadSupervisorConfig,
  localDay,
  localTime,
  validateSupervisorConfig,
} from './config';

test('the checked-in file loads and has every rule', () => {
  const config = loadSupervisorConfig();
  for (const code of FLAG_CODES) assert.ok(config.rules[code], code);
  assert.equal(config.rules.short_visit.severity, 'critical');
  assert.equal(config.rules.short_visit.minMinutes, 2);
  assert.equal(config.rules.poor_gps.maxAccuracyM, 30);
  assert.equal(config.rules.visits_too_close.minDistanceM, 10);
  assert.equal(config.map.missedRadiusM, 30);
  assert.equal(config.liveRefreshSeconds, 30);
});

test('a broken file is refused with the field named', () => {
  const good = structuredClone(loadSupervisorConfig());
  const broken = (change: (c: Record<string, unknown>) => void) => {
    const copy = structuredClone(good) as unknown as Record<string, unknown>;
    change(copy);
    return () => validateSupervisorConfig(copy);
  };
  assert.throws(
    broken((c) => delete (c['rules'] as Record<string, unknown>)['poor_gps']),
    /rules\.poor_gps is missing/,
  );
  assert.throws(broken((c) => (c['timezone'] = 'Mars/Olympus')), /timezone/);
  assert.throws(
    broken((c) => ((c['map'] as { overpassUrl: string }).overpassUrl = 'http://x')),
    /https/,
  );
  assert.throws(
    broken((c) => ((c['map'] as { fallbackGeoJson: string }).fallbackGeoJson = '../x.json')),
    /inside config/,
  );
  assert.throws(broken((c) => (c['dailyTargets'] = { naps: { min: 1 } })), /naps/);
});

test('fillWords fills known names and leaves the rest', () => {
  assert.equal(fillWords('{a} and {b}', { a: 1 }), '1 and {b}');
});

test('days and times are counted in the configured zone', () => {
  // 20:00 UTC is already the next day in India.
  assert.equal(localDay('2026-12-23T20:00:00Z', 'Asia/Kolkata'), '2026-12-24');
  assert.equal(localTime('2026-12-23T05:00:00Z', 'Asia/Kolkata'), '10:30');
});
