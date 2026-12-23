import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Buildings } from './buildings';
import { loadSupervisorConfig, type SupervisorConfig } from './config';
import { flaggedVisits } from './flags';
import { evidence, skip } from './fixtures.test-helpers';
import { buildingStatus, dayCounts, dayView, liveItems, revisitList, targetLines } from './report';

const config = loadSupervisorConfig();

/** A ~22 m square building whose south-west corner is at (lat, lng). */
function building(id: string, lat: number, lng: number) {
  return {
    type: 'Feature' as const,
    properties: { id },
    geometry: {
      type: 'Polygon' as const,
      coordinates: [
        [
          [lng, lat],
          [lng + 0.0002, lat],
          [lng + 0.0002, lat + 0.0002],
          [lng, lat + 0.0002],
          [lng, lat],
        ],
      ],
    },
  };
}

const buildings: Buildings = {
  type: 'FeatureCollection',
  features: [
    building('way/1', 12.9364, 77.6191), // the visit is on its corner
    building('way/2', 12.9369, 77.6191), // ~33 m north of the visit's building: missed, on the route
    building('way/3', 12.94, 77.625), // far away: missed, not on the route
  ],
};

const child = evidence().children[0]!;
const day = [
  evidence({ visitId: 'v-clean-1', children: [child, { ...child, index: 2, status: 'referred', referralReason: 'child_sick' }] }),
  evidence({ visitId: 'v-short-2', minutes: 1, lat: 12.9, startedAt: '2026-12-23T06:00:00.000Z' }),
  evidence({ visitId: 'v-revisit', revisit: true, lat: 12.91, children: [] }),
  skip({ visitId: 's-closed-1', lat: 12.92 }),
  skip({ visitId: 's-noreason', lat: 12.93, skipReasonGiven: false }),
  evidence({ visitId: 'v-cancel', stage: 'analysed', lat: 12.95 }),
];

test('counts: visits, new households, children dosed, referrals, skips, flags', () => {
  const counts = dayCounts(day, flaggedVisits(day, day, config));
  assert.deepEqual(counts, {
    visits: 3,
    households: 2,
    childrenDosed: 2,
    referrals: 1,
    skips: 2,
    flaggedVisits: 2,
    flags: 2,
    notFiled: 1,
  });
});

test('targets: a min is met at or above, a max at or below, no target is null', () => {
  const custom = structuredClone(config) as SupervisorConfig;
  custom.dailyTargets = { visits: { min: 3 }, skips: { max: 1 } };
  const counts = dayCounts(day, []);
  const lines = Object.fromEntries(targetLines(counts, custom).map((l) => [l.key, l.met]));
  assert.equal(lines['visits'], true);
  assert.equal(lines['skips'], false);
  assert.equal(lines['households'], null);
});

test('a building is missed with no door within 30 m', () => {
  const status = buildingStatus(buildings, day, 30);
  assert.deepEqual(status.map((s) => s.missed), [false, true, true]);
  assert.equal(status[0]!.nearestM, 0);
  assert.ok(status[1]!.nearestM! > 30 && status[1]!.nearestM! < 100);
  assert.deepEqual(buildingStatus(buildings, [], 30).map((s) => [s.missed, s.nearestM]), [
    [true, null],
    [true, null],
    [true, null],
  ]);
});

test('the revisit list: flagged visits, then other skips, then missed buildings on the route', () => {
  const flagged = flaggedVisits(day, day, config);
  const list = revisitList(day, flagged, buildingStatus(buildings, day, 30), config);
  assert.deepEqual(list.items, [
    {
      title: '11:30 · Visit v-short-',
      place: '12.90000, 77.61910',
      points: [
        {
          words: 'The visit took 1 min; a full visit usually takes at least 2 min.',
          later: 'Revisit and check the children were dosed; ask to see the empty blister packs.',
        },
      ],
    },
    {
      title: '10:35 · Skip s-noreas',
      place: '12.93000, 77.61910',
      points: [{ words: 'The house was skipped with no reason.', later: "Add to tomorrow's route." }],
    },
    {
      title: '10:35 · Skip s-closed',
      place: '12.92000, 77.61910',
      points: [{ words: 'The door was closed or nobody was home.', later: "Add to tomorrow's route." }],
    },
    {
      title: 'Building way/2',
      place: '12.93700, 77.61920',
      points: [
        {
          words: 'No door was recorded within 30 m of this building.',
          later: "Check whether it is a home; if so, add to tomorrow's route.",
        },
      ],
    },
  ]);
  assert.equal(list.moreMissed, 0);
  assert.ok(!JSON.stringify(list).match(/Test|Child [A-Z]/), 'no names');
});

test('live items carry the worker phone only when config has one', () => {
  const withPhone = structuredClone(config) as SupervisorConfig;
  withPhone.workers = { 'worker-1': { phone: '+910000000000' } };
  const flagged = flaggedVisits(day, day, config);
  assert.equal(liveItems(flagged, config)[0]!.phone, null);
  const item = liveItems(flagged, withPhone)[0]!;
  assert.equal(item.phone, '+910000000000');
  assert.equal(item.time, '11:30');
  assert.equal(item.critical, true);
});

test('the day view puts filed doors on the map and marks missed buildings', () => {
  const view = dayView('2026-12-23', day, day, { buildings, source: 'cached file' }, config);
  assert.equal(view.map.points.length, 5, 'the cancelled visit is not a door');
  assert.equal(view.map.missedBuildings, 2);
  assert.deepEqual(view.map.buildings.features.map((f) => f.properties.missed), [false, true, true]);
  assert.equal(view.map.buildingsSource, 'cached file');
  assert.equal(view.live.length, 2);
  assert.deepEqual(view.map.missedWording, {
    words: 'No door was recorded within 30 m of this building.',
    why: 'People may live here and have been missed.',
    later: "Check whether it is a home; if so, add to tomorrow's route.",
  });
});

test('the revisit list keeps the nearest missed buildings and points to the map for the rest', () => {
  const capped = structuredClone(config) as SupervisorConfig;
  capped.map.maxMissedOnRevisit = 1;
  const many: Buildings = {
    type: 'FeatureCollection',
    features: [building('way/far', 12.9369, 77.6191), building('way/near', 12.93675, 77.6191)],
  };
  const doors = [evidence({ visitId: 'only' })];
  const list = revisitList(doors, [], buildingStatus(many, doors, 30), capped);
  assert.deepEqual(list.items.map((i) => [i.title, i.place]), [['Building way/near', '12.93685, 77.61920']]);
  assert.equal(list.moreMissed, 1);
});
