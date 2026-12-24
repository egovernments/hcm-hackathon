import assert from 'node:assert/strict';
import { test } from 'node:test';

import { campaignFacts } from './campaign';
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
  assert.throws(broken((c) => delete (c['passed'] as Record<string, unknown>)['gps']), /passed\.gps is empty/);
  const tiles = (c: Record<string, unknown>) => (c['map'] as { tiles: Record<string, unknown> }).tiles;
  assert.throws(broken((c) => (tiles(c)['url'] = 'http://tile.example/{z}/{x}/{y}.png')), /map\.tiles\.url/);
  assert.throws(broken((c) => (tiles(c)['referrerPolicy'] = 'no-referrer')), /referrerPolicy must send a referrer/);
  assert.throws(broken((c) => (tiles(c)['attribution'] = '')), /map\.tiles\.attribution/);
  const rule = (c: Record<string, unknown>, code: string) =>
    (c['rules'] as Record<string, Record<string, unknown>>)[code]!;
  assert.throws(broken((c) => (rule(c, 'wrong_pack')['later'] = ' ')), /rules\.wrong_pack\.later is empty/);
  assert.throws(broken((c) => delete rule(c, 'poor_gps')['why']), /rules\.poor_gps\.why is empty/);
  assert.throws(broken((c) => (rule(c, 'key_message_missed')['messages'] = {})), /key_message_missed\.messages/);
  assert.throws(broken((c) => (rule(c, 'no_pack_seen')['evidenceSteps'] = [])), /no_pack_seen\.evidenceSteps/);
  assert.throws(broken((c) => delete rule(c, 'no_pack_seen')['evidenceSteps']), /no_pack_seen\.evidenceSteps/);
  assert.throws(broken((c) => delete (c['possiblyMissed'] as Record<string, unknown>)['later']), /possiblyMissed\.later/);
  assert.throws(
    broken((c) => ((c['skipped'] as Record<string, unknown>)['closed'] = { words: 'Closed.' })),
    /skipped\.closed\.later/,
  );
});

test('every rule has the four plain parts, and the key messages are real SOP steps', () => {
  const config = loadSupervisorConfig();
  for (const code of FLAG_CODES) {
    const rule = config.rules[code];
    for (const part of [rule.words, rule.why, rule.now, rule.later]) assert.ok(part.trim(), code);
  }
  const steps = new Set(campaignFacts().stepIds.values());
  const ids = Object.keys(config.rules.key_message_missed.messages ?? {});
  assert.deepEqual(ids.sort(), ['normal.handover', 'normal.msg_fever', 'normal.msg_vomiting']);
  for (const id of ids) assert.ok(steps.has(id), `${id} is not a step in the SOP file`);
  for (const id of config.rules.no_pack_seen.evidenceSteps ?? []) {
    assert.ok(steps.has(id), `${id} is not a step in the SOP file`);
  }
});

test('fillWords fills known names and leaves the rest', () => {
  assert.equal(fillWords('{a} and {b}', { a: 1 }), '1 and {b}');
});

test('days and times are counted in the configured zone', () => {
  // 20:00 UTC is already the next day in India.
  assert.equal(localDay('2026-12-23T20:00:00Z', 'Asia/Kolkata'), '2026-12-24');
  assert.equal(localTime('2026-12-23T05:00:00Z', 'Asia/Kolkata'), '10:30');
});
