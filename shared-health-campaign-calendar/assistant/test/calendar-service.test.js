// The team's calendar service: its real answer shapes, read into the shared list.
import test from 'node:test';
import { up } from './helpers.js';
import assert from 'node:assert/strict';
import { createCalendarSync } from '../src/calendar-source.js';
import { createTools } from '../src/assistant/tools.js';
import { listCampaigns, listDecided, listFlags, listVerdicts } from '../src/campaigns.js';
import { readConfig } from '../src/config.js';
import { openStore } from '../src/store.js';

const day = (d) => Date.parse(`${d}T00:00:00Z`);
const lastMoment = (d) => Date.parse(`${d}T23:59:59.999Z`);
const camp = (id, more = {}) => ({ id, sourceSystem: 'HCM', externalId: `x-${id}`, campaignName: `Campaign ${id}`, projectType: 'SMC', organisationName: 'Ministry of Health', status: 'PLANNED', startDate: day('2027-04-02'), endDate: lastMoment('2027-04-06'), lastModifiedTime: 1, ...more });
const AREAS = { '': [['testland', 'Testland', 'Country']], testland: [['testland/north', 'North', 'State']], 'testland/north': [['testland/north/d1', 'D1', 'District'], ['testland/north/d2', 'D2', 'District']], 'testland/north/d1': [['testland/north/d1/w1', 'W1', 'Ward']] };

function service({ campaigns, details = {}, clashes = [] }) {
  const state = { campaigns, details, clashes, calls: [], down: null };
  const json = (body) => ({ ok: true, json: async () => body });
  const fetcher = async (address, options = {}) => {
    const url = new URL(address);
    const path = url.pathname.replace('/campaign-calendar', '');
    state.calls.push(path);
    if (state.down && path.startsWith(state.down)) return { ok: false, status: 503 };
    const { limit, offset } = options.body ? JSON.parse(options.body).SearchCriteria : {};
    if (path === '/v1/campaign/_search') return json({ Campaigns: state.campaigns.slice(offset, offset + limit), totalCount: state.total ?? state.campaigns.length });
    if (path === '/v1/clash/_search') return json({ Clashes: state.clashes.slice(offset, offset + limit), totalCount: state.clashes.length });
    if (path === '/v1/areas') return json({ Areas: (AREAS[url.searchParams.get('parent') ?? ''] ?? []).map(([key, name, levelName]) => ({ key, name, levelName })) });
    return json({ Boundaries: [], areas: [], ...state.details[path.split('/').at(-1)] });
  };
  const store = openStore(':memory:');
  const sync = createCalendarSync({ store, config: readConfig({ CALENDAR_SERVICE_URL: 'http://calendar.test/campaign-calendar/' }), fetcher });
  return { state, store, sync, list: () => listCampaigns(store) };
}

test('areas by name: people see the real names, a state counts as its districts, a ward as its district', async () => {
  const s = service({ campaigns: [camp('a'), camp('b'), camp('c')], details: { a: { areas: ['testland/north'] }, b: { areas: ['testland/north/d1/w1'] }, c: { areas: ['testland/north/d2'] } } });
  await s.sync.now();
  const at = Object.fromEntries(s.list().map((c) => [c.externalId, c.areas.map((a) => `${a.district}, ${a.region}, ${a.country}`)]));
  assert.deepEqual(at, { 'x-a': ['D1, North, Testland', 'D2, North, Testland'], 'x-b': ['D1, North, Testland'], 'x-c': ['D2, North, Testland'] });
  assert.deepEqual([s.list()[0].start, s.list()[0].end], ['2027-04-02', '2027-04-06']);
});
test('a country left out of the list of countries keeps its name and its places', async () => {
  AREAS['far land'] = [['far land/west', 'West', 'Province']];
  AREAS['far land/west'] = [['far land/west/w1', 'W1', 'District']];
  const s = service({ campaigns: [camp('a')], details: { a: { areas: ['far land', 'far land/west', 'far land/west/w1'] } } });
  await s.sync.now();
  assert.deepEqual(s.list()[0].areas.map((a) => [a.district, a.region, a.country]), [['W1', 'West', 'Far Land']]);
});
test('a district listed with its state and country, as HCM sends it, is that district only', async () => {
  const s = service({ campaigns: [camp('a')], details: { a: { areas: ['testland', 'testland/north', 'testland/north/d1'] } } });
  await s.sync.now();
  assert.deepEqual(s.list()[0].areas.map((a) => a.district), ['D1']);
});
test('areas by code only: the district and its province are read from the codes', async () => {
  const Boundaries = [['MZ', 'Country'], ['MZ_NAMPULA', 'Province'], ['MZ_NAMPULA_ANGOCHE', 'District'], ['MZ_NAMPULA_ANGOCHE_X', 'Locality'], ['IN_BR_006', 'LGA']].map(([code, type]) => ({ code, type }));
  const s = service({ campaigns: [camp('a')], details: { a: { Boundaries } } });
  await s.sync.now();
  assert.deepEqual(s.list()[0].areas.map((a) => [a.district, a.region]).sort(), [['Angoche', 'Nampula'], ['IN_BR_006', null]]);
});
test('drafts and cancelled campaigns stay out, one without a district is reported', async () => {
  const areas = ['testland/north/d1'];
  const s = service({ campaigns: [camp('a'), camp('b', { status: 'DRAFT' }), camp('c', { status: 'CANCELLED' }), camp('d')], details: { a: { areas }, b: { areas }, c: { areas } } });
  assert.equal((await s.sync.now()).notRead, 1);
  assert.deepEqual(s.list().map((c) => c.externalId), ['x-a']);
  assert.match(s.sync.state().problem, /1 campaigns could not be read/);
});
test('more than one page; the second reading asks only for what changed', async () => {
  const campaigns = Array.from({ length: 450 }, (_, i) => camp(`c${i}`));
  const s = service({ campaigns, details: Object.fromEntries(campaigns.map((c) => [c.id, { areas: ['testland/north/d1'] }])) });
  assert.equal((await s.sync.now()).added, 450);
  s.state.calls.length = 0;
  campaigns[7] = { ...campaigns[7], lastModifiedTime: 2, endDate: lastMoment('2027-04-09') };
  assert.equal((await s.sync.now()).changed, 1);
  assert.equal(s.state.calls.filter((p) => p.startsWith('/v1/campaign/c')).length, 1);
});
test('two questions at once: the second waits for the reading under way, so it never says the calendar could not be read', async () => {
  const s = service({ campaigns: [camp('a')], details: { a: { areas: ['testland/north/d1'] } } });
  const seen = [];
  await Promise.all([1, 2].map(async () => { await s.sync.fresh(); seen.push(s.sync.state()); }));
  for (const { lastGood, lastTry } of seen) assert.ok(lastGood && lastGood >= lastTry);
});
test('half a list, or a service that is down, never removes campaigns', async () => {
  const s = service({ campaigns: [camp('a'), camp('b')], details: { a: { areas: ['testland/north/d1'] }, b: { areas: ['testland/north/d1'] } } });
  await s.sync.now();
  s.state.campaigns = [camp('a')];
  s.state.total = 2;
  assert.equal(await s.sync.now(), null);
  s.state.total = undefined;
  s.state.down = '/v1/campaign';
  assert.equal(await s.sync.now(), null);
  assert.equal(s.list().length, 2);
});
test('the calendar decides what can be combined; closed flags are left out; an agreement counts as settled', async () => {
  const areas = ['testland/north/d1'];
  const flag = (id, a, b, type, status) => ({ id, type, status, campaigns: [{ id: a }, { id: b }] });
  const s = service({ campaigns: ['a', 'b', 'c', 'd'].map((x) => camp(x)), details: Object.fromEntries(['a', 'b', 'c', 'd'].map((x) => [x, { areas }])), clashes: [flag(1, 'a', 'b', 'COMBINE', 'COMBINED'), flag(2, 'a', 'c', 'SAME_INTERVENTION', 'OPEN'), flag(3, 'b', 'c', 'COMBINE', 'RESOLVED'), flag(4, 'c', 'd', 'COMBINE', 'CONFIRMED_CLASH')] });
  await s.sync.now();
  assert.deepEqual([...listVerdicts(s.store)].sort(), [['hcm:x-a~hcm:x-b', 'combine'], ['hcm:x-c~hcm:x-d', 'clash']]);
  assert.deepEqual([...listDecided(s.store)], ['hcm:x-a~hcm:x-b']);
});
test('one number everywhere: the chat and the usage page count the pairs the calendar flags, and the chat names the rest', async () => {
  const areas = ['testland/north/d1'];
  const flag = { id: 1, type: 'SAME_INTERVENTION', status: 'OPEN', campaigns: [{ id: 'a' }, { id: 'b' }] };
  const s = service({ campaigns: ['a', 'b', 'c'].map((x) => camp(x)), details: Object.fromEntries(['a', 'b', 'c'].map((x) => [x, { areas }])), clashes: [flag] });
  assert.equal(listFlags(s.store), null, 'not read yet is not the same as none');
  await s.sync.now();
  const tools = createTools({ campaigns: s.list, today: () => '2026-12-22', flags: () => listFlags(s.store), verdicts: () => listVerdicts(s.store) })();
  const { tell } = (tools.run ?? tools.tools).find_clashes({});
  assert.equal(tell.totalClashes, 1);
  assert.equal(tell.alsoOnTheSameDaysButNotFlagged.total, 2);
  const { createOverview } = await import('../src/usage/overview.js');
  const page = await createOverview({ config: { timeZone: 'UTC', sample: false, links: {} }, today: () => '2026-12-22', campaigns: s.list, flags: () => listFlags(s.store), reading: () => null, website: { ever: () => false }, questions: () => [], log: { list: () => [] }, service: { summary: async () => ({}), countries: async () => [], settings: async () => null, audit: async () => ({ entries: [], total: 0 }), about: () => new Map() } }).read(30);
  assert.equal(page.decide.open, tell.totalClashes);
});

test('the chat has no page of its own: its address leads to the calendar', async () => {
  for (const [env, status, to] of [[{ CALENDAR_URL: 'https://calendar.example/shared-calendar/' }, 302, 'https://calendar.example/shared-calendar/'], [{}, 404, null], [{ SAMPLE_DATA: 'true' }, 200, null]]) {
    const app = await up(null, env);
    try {
      const page = await fetch(app.base.replace('v1', ''), { redirect: 'manual' });
      assert.deepEqual([page.status, page.headers.get('location')], [status, to]);
      assert.equal((await fetch(app.base.replace('v1', 'campaign-assistant.js'))).status, 200);
      assert.equal((await fetch(`${app.base}/board`)).status, 404);
    } finally { await app.stop(); }
  }
});
