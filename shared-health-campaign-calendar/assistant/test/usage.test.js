import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { saveCampaign, listCampaigns } from '../src/campaigns.js';
import { createLog } from '../src/usage/log.js';
import { createWatch } from '../src/usage/watch.js';
import { createOverview } from '../src/usage/overview.js';
import { filledStore, LIST, TODAY, script, up } from './helpers.js';

const find = (id) => structuredClone(LIST.find((c) => c.externalId === id));
function watched() {
  const store = filledStore();
  const log = createLog(store, 'UTC');
  let day = TODAY;
  const watch = createWatch({ log, campaigns: () => listCampaigns(store), today: () => day });
  watch();
  return { store, log, watch, on: (d) => { day = d; }, kinds: () => log.list().map((e) => e.kind) };
}
// A clash written by hand: found, then perhaps settled.
const clash = (id, found, first, days, settled, how) => [
  { day: found, at: found, kind: 'clash_found', clash: id, data: { a: { name: 'A', source: 'hcm' }, b: { name: 'B', source: 'csv', organisation: 'NGO' }, first, last: first, districts: [{ name: 'Kanam' }], districtDays: days } },
  ...(settled ? [{ day: settled, at: settled, kind: 'clash_settled', clash: id, data: { how } }] : []),
];
// The page's numbers from a list of events alone, as when there is no calendar service.
const pageOf = (events, { questions = [], campaigns = [], days = 90 } = {}) => createOverview({
  config: { timeZone: 'UTC', sample: false, links: {} }, today: () => TODAY, campaigns: () => campaigns, flags: () => null, reading: () => null, website: { ever: () => false }, questions: () => questions,
  log: { list: () => events.flat().map((e) => ({ ...e, at: `${e.day}T10:00:00Z` })).sort((a, b) => a.at.localeCompare(b.at)) },
}).read(days);
const FIVE = [clash('1', '2026-11-01', '2026-12-01', 6, '2026-11-11', 'moved'), clash('2', '2026-11-01', '2026-12-05', 4, '2026-11-20', 'together'), clash('3', '2026-11-20', '2026-12-10', 5), clash('4', '2026-12-01', '2027-01-10', 5), clash('5', '2026-11-05', '2026-12-08', 3, '2026-11-06', 'removed')];

test('usage: settled, went ahead, waiting and cancelled are told apart, with the calendar and without it', async () => {
  const { impact: i, overlaps } = await pageOf(FIVE);
  assert.deepEqual([i.withCalendar, i.withoutCalendar], [{ waiting: 1, settled: 2, wentAhead: 1, closed: 1 }, { waiting: 1, wentAhead: 3, closed: 1 }]);
  assert.deepEqual([i.datesMoved, i.runTogether, i.districtDaysFreed], [1, 1, 6], 'only moved dates free district days, and only for the overlap that moved');
  assert.equal(overlaps.foundDaysAhead, 33, 'days from found to first: 20 30 33 34 40');
});
test('usage: a past day shows only what was known then', async () => {
  const { days } = (await pageOf([FIVE[0]])).impact;
  const on = (day) => days.find((d) => d.day === day).withCalendar;
  assert.deepEqual([on('2026-10-31').waiting, on('2026-11-10').waiting, on('2026-11-11').settled], [0, 1, 1]);
});
test('usage: settling on or after the first shared day is too late', async () => {
  assert.equal((await pageOf([clash('1', '2026-11-01', '2026-12-01', 6, '2026-12-01', 'together')])).impact.withCalendar.wentAhead, 1);
});
test('usage: an empty calendar gives zeros and nulls, not a broken page', async () => {
  const o = await pageOf([]);
  assert.deepEqual([o.decide.open, o.overlaps.foundDaysAhead, o.overlaps.medianDaysToDecide, o.content.campaigns, o.content.load.places.length, o.questions.asked.now, o.reach.emailsSent], [0, null, null, 0, 0, 0, null]);
});
test('usage: a place without campaigns is a gap in the calendar, not a failed answer', async () => {
  const q = (place, outcome, words = null) => ({ at: `${TODAY}T09:00:00Z`, place, outcome, words, topic: 'campaigns', useful: null, cost: null });
  const { questions } = await pageOf([], { campaigns: listCampaigns(filledStore()), questions: [q('Bokkos', 'none_found'), q('Bokkos', 'none_found'), q('Kanam, Plateau, Nigeria', 'none_found'), q(null, 'missed', 'how many children?')] });
  assert.deepEqual([questions.unknownPlaces, questions.answered.now, questions.missed.map((m) => m.words)], [[{ name: 'Bokkos', count: 2 }], 3, ['how many children?']]);
});

test('watch: finds the clash once, and nothing new when nothing changed', () => {
  const w = watched();
  assert.equal(w.kinds().filter((k) => k === 'clash_found').length, 1);
  const n = w.kinds().length;
  w.watch(); createWatch({ log: w.log, campaigns: () => listCampaigns(w.store), today: () => TODAY })();
  assert.equal(w.kinds().length, n, 'also after a restart');
});
test('watch: moved dates settle a clash, a smaller overlap only changes it', () => {
  const w = watched();
  saveCampaign(w.store, { ...find('D1'), start: '2027-01-20', end: '2027-01-25' }, 't'); w.watch();
  assert.equal(w.kinds().at(-1), 'clash_changed');
  saveCampaign(w.store, { ...find('D1'), start: '2027-01-22', end: '2027-01-26' }, 't'); w.watch();
  assert.deepEqual([w.kinds().at(-1), w.log.list().at(-1).data.how], ['clash_settled', 'moved']);
});
test('watch: a cancelled campaign is not counted as settled, and a clash that passed is no success', () => {
  const w = watched();
  w.store.run("UPDATE campaign SET active = 0 WHERE external_id = 'D1'"); w.watch();
  assert.equal(w.log.list().find((e) => e.kind === 'clash_settled').data.how, 'removed');
  const x = watched(); x.on('2027-02-01'); x.watch();
  assert.ok(x.kinds().includes('clash_ended') && !x.kinds().includes('clash_settled'));
});

test('watch: a pair that agreed to run together is not found again after a restart, and is when its days part and meet anew', () => {
  const w = watched();
  const id = w.log.list().find((e) => e.kind === 'clash_found').clash;
  const again = (decided) => createWatch({ log: w.log, campaigns: () => listCampaigns(w.store), today: () => TODAY, decided: () => new Set(decided) });
  again([id])();
  assert.equal(w.log.list().at(-1).data.how, 'together');
  const n = w.kinds().length;
  const next = again([id]); next(); assert.equal(w.kinds().length, n);
  saveCampaign(w.store, { ...find('D1'), start: '2027-02-20', end: '2027-02-25' }, 't'); next();
  saveCampaign(w.store, find('D1'), 't'); again([])();
  assert.equal(w.kinds().filter((k) => k === 'clash_found').length, 2);
});

const on = await up(script({ use: [['find_campaigns', { place: 'Bokkos' }]] }, 'I do not see Bokkos in this calendar.'), { USAGE_PAGE: 'on', USAGE_KEY: 'team-code', ASSISTANT_API_KEY: 'other' });
after(() => on.stop());
const root = on.base.replace('/assistant/v1', '/usage');
const read = async (key = 'team-code', path = 'overview') => (await fetch(`${root}/v1/${path}`, { headers: { 'X-Api-Key': key } }));

test('usage calls: its own key, and nothing of the old lists is served', async () => {
  assert.equal((await fetch(`${root}/v1/overview`)).status, 401);
  assert.equal((await read('other')).status, 401, 'the key of the chat does not open it');
  assert.equal((await read()).status, 200);
  for (const old of ['log', 'events']) assert.equal((await read('team-code', old)).status, 404);
});
test('usage page: opens under any proxy address, with every file it asks for', async () => {
  const moved = await fetch(`${root}/`, { redirect: 'manual' });
  assert.equal(moved.headers.get('location'), '../assistant/usage/');
  const page = `${on.base.replace('/v1', '')}/usage/`;
  assert.equal((await fetch(`${page}v1/overview`)).status, 401);
  const seen = new Set();
  const load = async (address) => {
    if (seen.has(address)) return;
    seen.add(address);
    const res = await fetch(address);
    assert.equal(res.status, 200, address);
    if (!/\.(js|css)$|\/$/.test(address)) return;
    const text = await res.text();
    for (const [, there] of text.matchAll(/(?:^import .* from '|(?:href|src)="|url\()([^'")#]+\.(?:js|css|woff2|svg|png))/gm)) {
      assert.ok(!there.startsWith('/'), `${there} only works at one address`);
      await load(new URL(there, address).href);
    }
  };
  await load(page);
  assert.ok(seen.size > 15);
});
test('usage: a place the chat could not find reaches the page', async () => {
  await on.ask('Any campaign in Bokkos?');
  assert.deepEqual({ ...on.store.get('SELECT place, outcome FROM question') }, { place: 'Bokkos', outcome: 'none_found' });
});
const askPage = (body, base = root, key = 'team-code') => fetch(`${base}/v1/ask`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Api-Key': key }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, ...(await r.json()) }));
test('ask: a number that is not in the figures is held back, a true one is shown', async () => {
  const x = await up(script('One clash is open. [show: decide]', 'There are 987 clashes. [show: decide]', 'The page has 1 clash. [show: elsewhere]'), { USAGE_PAGE: 'on', USAGE_KEY: 'team-code' });
  try {
  const base = x.base.replace('/assistant/v1', '/usage');
  assert.equal((await askPage({ question: 'hi' }, base, 'wrong')).status, 401);
  assert.equal((await askPage({ question: '' }, base)).status, 400);
  assert.equal((await askPage({ question: 'x'.repeat(301) }, base)).status, 400);
  assert.equal((await askPage({ question: 'How many?', days: 12 }, base)).status, 400);
  assert.deepEqual(await askPage({ question: 'How many are open?' }, base), { status: 200, text: 'One clash is open.', show: 'decide' });
  assert.ok(!(await askPage({ question: 'How many?' }, base)).text.includes('987'));
  assert.equal((await askPage({ question: 'How many now?' }, base)).show, null);
  } finally { await x.stop(); }
});
test('ask: without a key it says so, and the page still reads', async () => {
  const x = await up(null, { USAGE_PAGE: 'on', USAGE_KEY: 'team-code' });
  const base = x.base.replace('/assistant/v1', '/usage');
  assert.equal((await askPage({ question: 'How many?' }, base)).status, 503);
  assert.equal((await fetch(`${base}/v1/overview`, { headers: { 'X-Api-Key': 'team-code' } })).status, 200);
  await x.stop();
});
test('usage: a broken usage list does not stop the chat', async () => {
  on.store.run('DROP TABLE usage_event');
  on.usage.look();
  assert.equal((await fetch(`${on.base}/health`)).status, 200);
});
test('usage: off unless switched on', async () => {
  const off = await up(null);
  assert.equal((await fetch(`${off.base.replace('/assistant/v1', '/usage')}/`)).status, 404);
  assert.equal((await fetch(`${off.base.replace('/v1', '')}/usage/`)).status, 404);
  assert.throws(() => off.store.get('SELECT 1 FROM usage_event'));
  await off.stop();
});
