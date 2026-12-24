import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';

import { closeVisitStore } from '../db/visits';
import { createApp } from '../index';
import { clearBuildingsCache, setBuildingsFetcher } from './buildings';
import { localDay, loadSupervisorConfig } from './config';
import { evidence, skip } from './fixtures.test-helpers';
import { clearPasscodeFailures, daysBefore, PASSCODE_HEADER, passcodeMatches } from './route';
import { saveEvidence } from './store';

const PASSCODE = 'test-passcode-not-real';
let base = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;

const get = (url: string, passcode?: string) =>
  fetch(`${base}${url}`, { headers: passcode === undefined ? {} : { [PASSCODE_HEADER]: passcode } });

before(async () => {
  await closeVisitStore();
  process.env.DASTAK_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dastak-route-')), 'v.db');
  // Offline: Overpass "fails", so the cached file is used.
  setBuildingsFetcher(async () => {
    throw new Error('offline');
  });
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  server.close();
  await closeVisitStore();
  clearBuildingsCache();
  delete process.env.DASTAK_DB_PATH;
  delete process.env.SUPERVISOR_PASSCODE;
});

beforeEach(() => {
  process.env.SUPERVISOR_PASSCODE = PASSCODE;
  clearPasscodeFailures();
});

test('passcode comparison', () => {
  assert.equal(passcodeMatches('abc', 'abc'), true);
  assert.equal(passcodeMatches('abc', 'abcd'), false);
  assert.equal(passcodeMatches('', 'abc'), false);
});

test('days before a day, for the look-back window', () => {
  assert.deepEqual(daysBefore('2026-03-01', 2), ['2026-03-01', '2026-02-28', '2026-02-27']);
});

test('with no passcode set, the page and the API do not exist', async () => {
  delete process.env.SUPERVISOR_PASSCODE;
  assert.equal((await get('/supervisor')).status, 404);
  assert.equal((await get('/supervisor/main.js')).status, 404);
  assert.equal((await get('/api/supervisor/live', 'anything')).status, 404);
  process.env.SUPERVISOR_PASSCODE = '   ';
  assert.equal((await get('/api/supervisor/session', '   ')).status, 404);
});

test('with a passcode set, the page is served', async () => {
  const res = await get('/supervisor');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /html/);
  const html = await res.text();
  assert.match(html, /Dastak supervisor/);
  assert.equal((await get('/supervisor/view.js')).status, 200);
  // Tile servers refuse a request with no referrer: neither the header nor the page may say no-referrer.
  assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.doesNotMatch(html, /no-referrer/);
  assert.match(html, /<meta name="referrer" content="strict-origin-when-cross-origin"/);
});

test('the API needs the passcode, in a header', async () => {
  assert.equal((await get('/api/supervisor/session')).status, 401);
  assert.equal((await get('/api/supervisor/session', 'wrong')).status, 401);
  const ok = await get('/api/supervisor/session', PASSCODE);
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get('cache-control'), 'no-store');
});

test('too many wrong passcodes are refused for a while', async () => {
  for (let i = 0; i < 10; i++) await get('/api/supervisor/session', 'wrong');
  assert.equal((await get('/api/supervisor/session', PASSCODE)).status, 429);
});

test('live: today\'s flagged visits only, critical first', async () => {
  const { timezone } = loadSupervisorConfig();
  const now = Date.now();
  const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString();
  // Keep "today" safe near midnight: every visit is in today's local day.
  const sameDay = (iso: string) => localDay(iso, timezone) === localDay(new Date(now), timezone);
  const times = [0.5, 1, 1.5].map(at).filter(sameDay);
  if (times.length < 3) return;
  await saveEvidence(evidence({ visitId: 'live-clean', startedAt: times[2]!, lat: 1 }));
  await saveEvidence(evidence({ visitId: 'live-gps', startedAt: times[1]!, accuracyM: 80, lat: 2 }));
  await saveEvidence(evidence({ visitId: 'live-short', startedAt: times[2]!, minutes: 1, lat: 3 }));
  await saveEvidence(skip({ visitId: 'live-yesterday', endedAt: '2000-01-01T05:00:00Z', skipReasonGiven: false }));

  const res = await get('/api/supervisor/live', PASSCODE);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { refreshSeconds: number; items: Array<{ visitId: string; flags: unknown[] }> };
  assert.equal(body.refreshSeconds, 30);
  assert.deepEqual(body.items.map((i) => i.visitId), ['live-short', 'live-gps']);
  assert.ok('revisit' in body, 'the revisit list now sits on the Live tab');
});

test('day: every door with its card, and the map with the cached buildings', async () => {
  await saveEvidence(evidence({ visitId: 'day-1', startedAt: '2026-11-02T05:00:00Z', minutes: 1 }));
  await saveEvidence(skip({ visitId: 'day-2', endedAt: '2026-11-02T06:00:00Z', lat: 12.937, lng: 77.622 }));

  const res = await get('/api/supervisor/day?date=2026-11-02', PASSCODE);
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    doors: Array<{ visitId: string; status: string; hcmHouseholdId: string | null }>;
    map: { buildingsSource: string; missedBuildings: number; buildings: { features: Array<{ properties: { missed?: boolean } }> } };
  };
  assert.deepEqual(body.doors.map((d) => [d.visitId, d.status]), [
    ['day-2', 'clean'],
    ['day-1', 'critical'],
  ]);
  assert.equal(body.doors[1]!.hcmHouseholdId, 'hh-0001');
  assert.equal(body.map.buildingsSource, 'cached file');
  const shaded = body.map.buildings.features.filter((f) => f.properties.missed).length;
  assert.equal(body.map.missedBuildings, shaded);
  assert.ok(shaded > 0 && shaded < body.map.buildings.features.length);

  assert.equal((await get('/api/supervisor/day?date=yesterday', PASSCODE)).status, 400);
});

test('day filter: each day holds its own visits by local date, and no date is today', async () => {
  const { timezone } = loadSupervisorConfig();
  // 00:30 on 5 Nov in India is still 4 Nov in UTC: it belongs to 5 Nov.
  await saveEvidence(evidence({ visitId: 'd4-late', startedAt: '2026-11-04T17:00:00Z', minutes: 1, lat: 4 }));
  await saveEvidence(evidence({ visitId: 'd5-early', startedAt: '2026-11-04T19:00:00Z', minutes: 1, lat: 5 }));
  await saveEvidence(evidence({ visitId: 'now', startedAt: new Date().toISOString(), minutes: 1, lat: 6 }));

  type Live = { day: string; items: Array<{ visitId: string }>; days: Array<{ day: number; date: string }> };
  const live = async (query: string) => (await (await get(`/api/supervisor/live${query}`, PASSCODE)).json()) as Live;
  const ids = (body: Live) => body.items.map((i) => i.visitId);

  assert.deepEqual(ids(await live('?date=2026-11-04')), ['d4-late']);
  assert.deepEqual(ids(await live('?date=2026-11-05')), ['d5-early']);
  const map = (await (await get('/api/supervisor/day?date=2026-11-05', PASSCODE)).json()) as {
    doors: Array<{ visitId: string }>;
    map: { groupWithinM: number };
  };
  assert.deepEqual(map.doors.map((d) => d.visitId), ['d5-early']);
  assert.ok(map.map.groupWithinM > 0);

  const today = await live('');
  assert.equal(today.day, localDay(new Date(), timezone));
  assert.ok(ids(today).includes('now'));
  assert.ok(!ids(today).includes('d5-early'));
  assert.deepEqual(today.days[0], { day: 1, date: '2026-12-22' });
  assert.equal(today.days.length, 6);

  for (const bad of ['yesterday', '2026-13-40', '2026-02-30']) {
    assert.equal((await get(`/api/supervisor/live?date=${bad}`, PASSCODE)).status, 400, bad);
  }
});
