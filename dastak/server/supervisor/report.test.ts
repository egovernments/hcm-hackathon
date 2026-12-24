import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Buildings } from './buildings';
import { loadSupervisorConfig, type SupervisorConfig } from './config';
import { flaggedVisits, flagsFor } from './flags';
import { child as kid, evidence, skip } from './fixtures.test-helpers';
import { buildingStatus, doorCard, liveView, mapView, passedLines, revisitList } from './report';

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

const child = kid();
const flagsOf = (v: ReturnType<typeof evidence>) => flagsFor(v, [], config);
const day = [
  evidence({ visitId: 'v-clean-1', children: [child, { ...child, index: 2, status: 'referred', referralReason: 'child_sick' }] }),
  evidence({ visitId: 'v-short-2', minutes: 1, lat: 12.9, startedAt: '2026-12-23T06:00:00.000Z' }),
  evidence({ visitId: 'v-revisit', revisit: true, lat: 12.91, children: [] }),
  skip({ visitId: 's-closed-1', lat: 12.92 }),
  skip({ visitId: 's-noreason', lat: 12.93, skipReasonGiven: false }),
  evidence({ visitId: 'v-cancel', stage: 'analysed', lat: 12.95 }),
];

const status = (list = day) => buildingStatus(buildings, list, 30, 60);

test('a building is possibly missed only near the route: no door within 30 m, one within 60 m', () => {
  const s = status();
  assert.deepEqual(s.map((b) => b.missed), [false, true, false], 'way/3 is far from every door');
  assert.equal(s[0]!.nearestM, 0);
  assert.ok(s[1]!.nearestM! > 30 && s[1]!.nearestM! <= 60);
  assert.ok(s[2]!.nearestM! > 60);
  // No doors that day: nothing is on a route, so nothing is shaded.
  assert.deepEqual(status([]).map((b) => [b.missed, b.nearestM]), [
    [false, null],
    [false, null],
    [false, null],
  ]);
});

test('the revisit list: flagged visits, then other skips, then missed buildings on the route', () => {
  const flagged = flaggedVisits(day, day, config);
  const list = revisitList(day, flagged, status(), config);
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
  ]);
  assert.deepEqual(list.missed, {
    words: 'No door was recorded within 30 m of this building.',
    later: "Check whether it is a home; if so, add to tomorrow's route.",
    buildings: [{ id: 'way/2', place: '12.93700, 77.61920' }],
    more: 0,
  });
  assert.ok(!JSON.stringify(list).match(/Test|Child [A-Z]/), 'no names');
});

test('the revisit list keeps the nearest missed buildings and points to the map for the rest', () => {
  const capped = structuredClone(config) as SupervisorConfig;
  capped.map.maxMissedOnRevisit = 1;
  const many: Buildings = {
    type: 'FeatureCollection',
    features: [building('way/far', 12.9369, 77.6191), building('way/near', 12.93675, 77.6191)],
  };
  const doors = [evidence({ visitId: 'only' })];
  const list = revisitList(doors, [], buildingStatus(many, doors, 30, 60), capped);
  assert.deepEqual(list.missed.buildings, [{ id: 'way/near', place: '12.93685, 77.61920' }]);
  assert.equal(list.missed.more, 1);
});

test('a door card: red, orange or green, the HCM household id, children by number and band', () => {
  const critical = doorCard(evidence({ minutes: 1 }), flagsOf(evidence({ minutes: 1 })), config);
  assert.equal(critical.status, 'critical');
  assert.deepEqual(critical.passed, [], 'a flagged door does not say why it passed');
  assert.equal(critical.hcmHouseholdId, 'hh-0001');
  assert.deepEqual(critical.children, [{ number: 1, of: 1, age: '12-59 months', status: 'delivered' }]);
  const family = evidence({ children: [kid({ index: 3, status: 'not_due', ageBand: null, ageBandMonths: null }), kid({ index: 2 })] });
  assert.deepEqual(
    doorCard(family, [], config).children.map((c) => [c.number, c.of, c.status]),
    [
      [2, 2, 'not_due'],
      [1, 2, 'delivered'],
    ],
  );
  assert.equal(doorCard(evidence({ accuracyM: 90 }), flagsOf(evidence({ accuracyM: 90 })), config).status, 'flagged');
  const clean = doorCard(evidence(), [], config);
  assert.equal(clean.status, 'clean');
  assert.ok(!JSON.stringify([critical, clean]).match(/Test|Child [A-Z]/), 'no names');
});

test('a green card says why it passed, from the facts known', () => {
  assert.deepEqual(passedLines(evidence(), config), [
    'The visit took 5 min.',
    'Someone in the family was heard answering.',
    'A pack was seen or mentioned for every child dosed.',
    'The location was accurate to 8 m.',
  ]);
  assert.deepEqual(
    passedLines(evidence({ minutes: null, accuracyM: null, caregiverVoice: 'unknown', children: [kid({ status: 'absent' })] }), config),
    ['Whether the family answered could not be told (no child under five).', 'No child was dosed, so no pack was due.'],
  );
  assert.deepEqual(passedLines(skip(), config), [
    'The door was closed or nobody was home.',
    'The worker said why the house was skipped.',
  ]);
});

test('live: flagged doors only, critical first, with the revisit list', () => {
  const view = liveView('2026-12-23', day, day, buildings, config);
  assert.equal(view.refreshSeconds, 30);
  assert.deepEqual(view.items.map((i) => [i.shortId, i.status]), [
    ['v-short-', 'critical'],
    ['s-noreas', 'flagged'],
  ]);
  assert.equal(view.items[0]!.time, '11:30');
  assert.equal(view.items[0]!.phone, null);
  assert.equal(view.revisit.items.length, 3);
  const withPhone = structuredClone(config) as SupervisorConfig;
  withPhone.workers = { 'worker-1': { phone: '+910000000000' } };
  assert.equal(liveView('2026-12-23', day, day, buildings, withPhone).items[0]!.phone, '+910000000000');
});

test('map: every filed door with its card, and a shaded count that matches the headline', () => {
  const view = mapView('2026-12-23', day, day, { buildings, source: 'cached file' }, config);
  assert.equal(view.doors.length, 5, 'the cancelled visit is not a door');
  assert.deepEqual(
    view.doors.map((d) => [d.shortId, d.status]),
    [
      ['v-short-', 'critical'],
      ['s-closed', 'clean'],
      ['s-noreas', 'flagged'],
      ['v-clean-', 'clean'],
      ['v-revisi', 'clean'],
    ],
  );
  const shaded = view.map.buildings.features.filter((f) => f.properties.missed).length;
  assert.equal(view.map.missedBuildings, shaded);
  assert.equal(shaded, 1);
  assert.equal(view.map.routeWithinM, 60);
  assert.equal(view.map.tiles.url, 'https://tile.openstreetmap.org/{z}/{x}/{y}.png');
  assert.equal(view.map.tiles.referrerPolicy, 'strict-origin-when-cross-origin');
  assert.match(view.map.tiles.attribution, /OpenStreetMap.*contributors/);
  assert.doesNotMatch(JSON.stringify(view.map.tiles), /carto|subdomains/i);
  assert.equal(view.map.buildingsSource, 'cached file');
  assert.deepEqual(view.map.missedWording, {
    words: 'No door was recorded within 30 m of this building.',
    why: 'People may live here and have been missed.',
    later: "Check whether it is a home; if so, add to tomorrow's route.",
  });
});

test('a visit with no worker id carries the configured label, and no phone', () => {
  const card = doorCard(evidence({ workerId: '' }), [], config);
  assert.equal(card.unnamedWorker, 'Worker not set');
  assert.equal(card.phone, null);
  assert.equal(doorCard(evidence({ workerId: 'worker-7' }), [], config).unnamedWorker, null);
  assert.equal(doorCard(evidence({ workerId: '' }), [], { ...config, unnamedWorker: undefined }).unnamedWorker, null);
});
