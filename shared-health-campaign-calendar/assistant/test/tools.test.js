import test from 'node:test';
import assert from 'node:assert/strict';
import { listCampaigns, listChanges, saveCampaign } from '../src/campaigns.js';
import { createHelp } from '../src/assistant/help.js';
import { createTools } from '../src/assistant/tools.js';
import { readPeriod } from '../src/assistant/simple.js';
import { filledStore, LIST, TODAY } from './helpers.js';

const open = (store = filledStore()) => createTools({ campaigns: () => listCampaigns(store), today: () => TODAY, help: createHelp(), changes: (since) => listChanges(store, since) })();
const names = (r) => r.view.rows.map((x) => x.name);

test('counts by place, type, time and organisation', () => {
  const { run } = open();
  assert.equal(run.find_campaigns({}).tell.total, 5);
  assert.deepEqual(names(run.find_campaigns({ type: 'polio' })), ['Polio house to house', 'Polio round Gaza']);
  assert.deepEqual(names(run.find_campaigns({ place: 'Plateau', from: '2027-01-01' })), ['Bednets Plateau', 'Vitamin A week']);
  assert.deepEqual(names(run.find_campaigns({ when: 'running' })), ['Polio house to house']);
  assert.equal(run.find_campaigns({ organisation: 'HCM' }).tell.total, 2);
  assert.equal(run.calendar_overview().tell.runningNow, 1);
});
test('a district uses its own dates, not the dates of the whole campaign', () => {
  const { run } = open();
  assert.equal(run.find_campaigns({ place: 'Wase', from: '2027-01-10', to: '2027-01-14' }).tell.total, 0);
  const [r] = run.find_campaigns({ place: 'Wase' }).view.rows;
  assert.deepEqual([r.start, r.end], ['2027-01-15', '2027-01-20']);
});
test('a wrong place or type stops the search and offers near names', () => {
  const { run } = open();
  assert.deepEqual(run.find_campaigns({ place: 'Kanem' }).tell.didYouMean, ['Kanam, Plateau, Nigeria']);
  assert.ok(run.find_campaigns({ place: 'Atlantis' }).tell.problem);
  assert.ok(run.find_campaigns({ type: 'cholera' }).tell.typesInCalendar.includes('Polio'));
  assert.ok(run.find_campaigns({ from: '2027-02-31' }).tell.problem);
});
test('a place may be said with the names above it, in any order', () => {
  const { run } = open();
  for (const place of ['Kanam, Plateau', 'Kanam Plateau', 'Nigeria / Plateau / Kanam', 'Kanam, Nigeria', 'Kanam LGA, Plateau State']) assert.equal(run.find_campaigns({ place }).view.title.startsWith('Kanam'), true, place);
  assert.ok(run.find_campaigns({ place: 'Kanam, Gaza' }).tell.problem);
});
test('nothing here: the same region is named, with its count', () => {
  const near = open().run.find_campaigns({ place: 'Wase', type: 'vitamin a' }).tell.elsewhereInTheSameRegion;
  assert.equal(near.region, 'Plateau, Nigeria');
  assert.equal(near.total, 1);
});
test('clashes need the same district and the same days', () => {
  const r = open().run.find_clashes({});
  assert.equal(r.tell.totalClashes, 1);
  assert.deepEqual(r.tell.clashes[0].where, [{ district: 'Kanam', firstSharedDay: '18 January 2027', lastSharedDay: '20 January 2027', sharedDays: 3 }]);
  assert.equal(open().run.find_clashes({ place: 'Wase' }).tell.totalClashes, 0);
});
test('campaigns that run close together are named, but never counted as a clash', () => {
  const at = (days, start, end, extra = {}) => filledStore([
    { source: 'hcm', externalId: 'A', name: 'Vitamin A north', type: 'VITAMIN-A', start: '2027-03-10', end: '2027-03-14', areas: days.map((district) => ({ district, region: 'Plateau', country: 'Nigeria' })) },
    { source: 'DHIS2', externalId: 'B', name: 'Measles north', type: 'MEASLES', organisation: 'Partner NGO', start, end, areas: [{ district: 'Kanam', region: 'Plateau', country: 'Nigeria' }], ...extra },
  ]);
  const ask = (store, input = { place: 'Kanam' }) => open(store).run.find_clashes(input).tell;
  const six = ask(at(['Kanam'], '2027-03-20', '2027-03-24'));
  assert.equal(six.totalClashes, 0);
  assert.deepEqual(six.closeButNoSharedDay.pairs, [{ first: 'Vitamin A north', next: 'Measles north', district: 'Kanam', firstEnds: '14 March 2027', nextStarts: '20 March 2027', daysApart: 6, sameType: false }]);
  assert.equal(ask(at(['Kanam'], '2027-03-28', '2027-03-30')).closeButNoSharedDay.total, 1);
  assert.equal(ask(at(['Kanam'], '2027-03-29', '2027-03-30')).closeButNoSharedDay, undefined);
  assert.equal(ask(at(['Wase'], '2027-03-20', '2027-03-24')).closeButNoSharedDay, undefined);
  assert.equal(ask(at(['Kanam'], '2027-03-20', '2027-03-24'), { place: 'Kanam', to: '2027-03-01' }).closeButNoSharedDay, undefined);
  const meets = ask(at(['Kanam', 'Wase', 'Toro', 'Mangu', 'Ningi'], '2027-03-12', '2027-03-16'));
  assert.deepEqual([meets.totalClashes, meets.closeButNoSharedDay], [1, undefined]);
  const rounds = filledStore([1, 2].map((n) => ({ source: 'hcm', externalId: `R${n}`, name: `SMC round ${n}`, type: 'SMC', start: `2027-03-${n}0`, end: `2027-03-${n}4`, areas: [{ district: 'Kanam', region: 'Plateau', country: 'Nigeria' }] })));
  assert.equal(ask(rounds).closeButNoSharedDay, undefined);
});
test('planned dates: free or not, and the nearest free days', async () => {
  const { run } = open();
  assert.equal((await run.check_dates({ place: 'Kanam', from: '2027-02-01', to: '2027-02-05' })).tell.free, true);
  const r = (await run.check_dates({ place: 'Kanam', from: '2027-01-15', to: '2027-01-19' }));
  assert.equal(r.tell.meets, 2);
  assert.deepEqual([r.view.before, r.view.after], [{ start: '2027-01-05', end: '2027-01-09' }, { start: '2027-01-24', end: '2027-01-28' }]);
});
test('free stretches skip busy days and never start in the past', async () => {
  const r = (await open().run.find_free_days({ place: 'Kanam', days: '5', from: '2026-12-01', to: '2027-01-31' }));
  assert.deepEqual(r.view.windows, [{ start: '2026-12-23', end: '2027-01-09', days: 18 }, { start: '2027-01-24', end: '2027-01-31', days: 8 }]);
  assert.equal((await open().run.find_free_days({ place: 'Kanam', days: '19', to: '2027-01-31' })).tell.total, 0);
  assert.ok((await open().run.find_free_days({ place: 'Kanam', days: 'five' })).tell.problem);
});
test('what changed: moved, districts, removed and new, but not the first filling', async () => {
  const store = filledStore();
  store.run("UPDATE change SET at = '2026-12-10T08:00:00.000Z'");
  assert.equal((await open(store).run.what_changed({})).tell.total, 0);
  saveCampaign(store, { ...LIST[1], start: '2027-01-25', end: '2027-01-30' }, 'test');
  saveCampaign(store, { ...LIST[2], areas: [{ district: 'Ningi', region: 'Bauchi', country: 'Nigeria' }] }, 'test');
  saveCampaign(store, { ...LIST[0], externalId: 'C9', name: 'New one' }, 'test');
  const r = await open(store).run.what_changed({ since: '2026-12-01' });
  assert.deepEqual(r.tell.byKind, { added: 1, 'districts changed': 1, moved: 1 });
  const moved = r.tell.changes.find((c) => c.what === 'moved');
  assert.equal(moved.before, '18 January 2027 to 23 January 2027');
  assert.equal(moved.after, '25 January 2027 to 30 January 2027');
  assert.match(r.tell.warning, /10 December 2026/);
});
test('periods in plain words', () => {
  for (const [s, from, to] of [['this month', '2026-12-01', '2026-12-31'], ['next month', '2027-01-01', '2027-01-31'], ['in January', '2027-01-01', '2027-01-31'], ['12 to 18 January', '2027-01-12', '2027-01-18'], ['2027-02-01 to 2027-02-03', '2027-02-01', '2027-02-03']]) {
    const p = readPeriod(s, TODAY);
    assert.deepEqual([p.from, p.to], [from, to], s);
  }
});
test('several clashes: the days from the first to the last shared day are worked out here, not by Claude', () => {
  const store = filledStore([...LIST, { source: 'DHIS2', externalId: 'X2', name: 'Measles catch-up', type: 'MEASLES', start: '2027-01-12', end: '2027-01-19', areas: [{ district: 'Kanam', region: 'Plateau', country: 'Nigeria' }] }]);
  const { tell } = open(store).run.find_clashes({ place: 'Kanam' });
  assert.deepEqual([tell.totalClashes, tell.firstSharedDayOfAll, tell.lastSharedDayOfAll], [3, '12 January 2027', '20 January 2027']);
});

test('a place written the way the microphone heard it is offered, never taken without asking', () => {
  const { run } = open(filledStore());
  for (const heard of ['Tributo', 'Sibuto', 'Shibuto', 'Shibu', 'Chibuta']) assert.deepEqual(run.find_clashes({ place: heard }).tell.didYouMean, ['Chibuto, Gaza, Mozambique'], heard);
  for (const heard of ['Khanam', 'Canam', 'Ganam']) assert.deepEqual(run.find_clashes({ place: heard }).tell.didYouMean, ['Kanam, Plateau, Nigeria'], heard);
  for (const other of ['Kano', 'Lagos', 'Kondoa', 'Bamako', 'Chibok']) assert.equal(run.find_clashes({ place: other }).tell.didYouMean, undefined, other);
});
test('a place in other letters is looked up again, not called missing', () => {
  const { run } = open();
  const { problem, placesInCalendar } = run.find_campaigns({ place: 'कनाम' }).tell;
  assert.match(problem, /English letters/);
  assert.ok(placesInCalendar.includes('Kanam'));
});
test('a disease means every type of campaign against it', () => {
  const { run } = open();
  const malaria = run.find_campaigns({ type: 'malaria' }).tell;
  assert.equal(malaria.total, run.find_campaigns({ type: 'bednets' }).tell.total + run.find_campaigns({ type: 'smc' }).tell.total);
  assert.equal(malaria.total, 2);
  assert.equal(run.find_campaigns({ type: 'पोलियो' }).tell.total, 2);
  assert.ok(run.find_campaigns({ type: 'unicorns' }).tell.problem);
});
