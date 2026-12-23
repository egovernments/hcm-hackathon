import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import {
  buildingsNow,
  clearBuildingsCache,
  fallbackBuildings,
  loadBuildings,
  overpassQuery,
  overpassToGeoJson,
  setBuildingsFetcher,
} from './buildings';
import { loadSupervisorConfig } from './config';

const { map } = loadSupervisorConfig();
afterEach(() => clearBuildingsCache());

const square = (id: number) => ({
  type: 'way',
  id,
  geometry: [
    { lat: 12.936, lon: 77.62 },
    { lat: 12.936, lon: 77.6202 },
    { lat: 12.9362, lon: 77.6202 },
    { lat: 12.936, lon: 77.62 },
  ],
});

test('the query asks for building ways in the configured box', () => {
  assert.equal(
    overpassQuery({ south: 1, west: 2, north: 3, east: 4 }, 9),
    '[out:json][timeout:9];way["building"](1,2,3,4);out geom;',
  );
});

test('Overpass ways become closed GeoJSON polygons; open ones are dropped', () => {
  const open = { ...square(2), geometry: square(2).geometry.slice(0, 3).concat({ lat: 1, lon: 1 }) };
  const result = overpassToGeoJson({ elements: [square(1), open, { type: 'node', id: 3 }] });
  assert.equal(result.features.length, 1);
  assert.equal(result.features[0]!.properties.id, 'way/1');
  assert.deepEqual(result.features[0]!.geometry.coordinates[0]![0], [77.62, 12.936]);
  assert.deepEqual(overpassToGeoJson(null).features, []);
});

test('the cached file in config loads and covers the area', () => {
  const answer = fallbackBuildings(map);
  assert.equal(answer.source, 'cached file');
  assert.ok(answer.buildings.features.length > 100);
});

test('Overpass is used when it answers, and kept for the cache time', async () => {
  let calls = 0;
  const fetcher = async (_url: string, init: RequestInit) => {
    calls++;
    assert.match(String(init.body), /data=/);
    return new Response(JSON.stringify({ elements: [square(7)] }), { status: 200 });
  };
  const first = await loadBuildings(map, fetcher, 0);
  assert.equal(first.source, 'overpass');
  assert.equal(first.buildings.features.length, 1);
  await loadBuildings(map, fetcher, 60_000);
  assert.equal(calls, 1);
  await loadBuildings(map, fetcher, map.cacheMinutes * 60_000 + 1);
  assert.equal(calls, 2);
});

test('Overpass down or empty falls back to the cached file', async () => {
  const down = await loadBuildings(map, async () => new Response('busy', { status: 429 }), 0);
  assert.equal(down.source, 'cached file');
  clearBuildingsCache();
  const empty = await loadBuildings(map, async () => new Response('{"elements":[]}', { status: 200 }), 0);
  assert.equal(empty.source, 'cached file');
  clearBuildingsCache();
  const thrown = await loadBuildings(map, async () => {
    throw new TypeError('fetch failed');
  }, 0);
  assert.equal(thrown.source, 'cached file');
});

test('the page never waits: the cached file now, Overpass in the background for next time', async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  let calls = 0;
  setBuildingsFetcher(async () => {
    calls++;
    await gate;
    return new Response(JSON.stringify({ elements: [square(9)] }), { status: 200 });
  });
  assert.equal(buildingsNow(map, 0).source, 'cached file');
  assert.equal(buildingsNow(map, 0).source, 'cached file');
  assert.equal(calls, 1, 'one request in flight at a time');
  release();
  await new Promise((resolve) => setTimeout(resolve, 10));
  const live = buildingsNow(map, 1);
  assert.equal(live.source, 'overpass');
  assert.equal(live.buildings.features.length, 1);
});
