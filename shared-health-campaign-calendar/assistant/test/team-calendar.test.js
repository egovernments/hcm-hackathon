// The whole way: the calendar's own service, over HTTP, into the chat's answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { sampleCalendar, startTeamCalendar } from '../demo/team-calendar.js';
import { script, TODAY, up } from './helpers.js';

test('the calendar service of the architecture document, from its rows to an answer', async () => {
  const calendar = await startTeamCalendar(sampleCalendar(TODAY));
  const env = { CALENDAR_SEARCH_URL: calendar.url, HCM_TIME_ZONE: 'Africa/Dar_es_Salaam' };
  const claude = script({ use: [['find_clashes', { place: 'Kondoa' }]] }, 'There are 3 clashes in Kondoa. The calendar marks measles and vitamin A as a pair that can be combined.');
  const app = await up(claude, env, []);
  try {
    await app.sync.now();
    const board = await (await fetch(`${app.base}/board`)).json();
    // Waiting and cancelled ones stay out; one campaign over two rows is one; two partners' number 1 stay two.
    assert.deepEqual(board.campaigns.map((c) => c.name).sort(), ['Bednets for families', 'Deworming in schools', 'Measles drive', 'Polio house to house', 'Vitamin A week']);
    const measles = board.campaigns.find((c) => c.name === 'Measles drive');
    assert.deepEqual([measles.type, measles.organisation, measles.source, measles.areas.length], ['Measles', 'Ministry of Health', 'HCM', 2]);

    const { answer } = await app.ask('Any clashes in Kondoa?');
    assert.equal(answer.mode, 'ai');
    const view = answer.views[0];
    assert.equal(view.total, 3);
    const look = Object.fromEntries(view.clashes.map((k) => [k.campaigns.map((c) => c.name).sort().join(' + '), k.look]));
    assert.deepEqual(look, { 'Measles drive + Vitamin A week': 'CAN_COMBINE', 'Bednets for families + Measles drive': 'CHECK_STAFF', 'Bednets for families + Vitamin A week': 'CHECK_STAFF' });
    assert.match(JSON.stringify(claude.calls[1].messages), /can be combined/);
    assert.ok(answer.readAt);

    // Dates moved in the calendar are seen at the next reading, and noted as a change.
    for (const r of calendar.state.campaigns) if (r.name === 'Vitamin A week') { r.start_date = '2027-03-01'; r.end_date = '2027-03-06'; }
    await app.sync.now();
    assert.equal((await app.ask('Any clashes in Kondoa?')).answer.views[0].total, 1);
    assert.match((await app.ask('What changed this week?')).answer.text, /1|one/i);

    // Its smaller lists can fail without hiding campaigns; when it is down, the last good copy still answers.
    calendar.state.down = ['organisations', 'clashes'];
    assert.equal((await app.sync.now()).found, 5);
    assert.ok((await (await fetch(`${app.base}/board`)).json()).campaigns.every((c) => c.organisation));
    calendar.state.down = ['campaigns'];
    assert.equal(await app.sync.now(), null);
    assert.equal((await app.ask('Any clashes in Kondoa?')).answer.views[0].total, 1);
    assert.equal((await (await fetch(`${app.base}/health`)).json()).campaigns.stale, true);
  } finally { await app.stop(); await calendar.stop(); }
});

test('the same calendar from a Spring service: other spelling, organisation inside, answers in pages', async () => {
  const data = sampleCalendar(TODAY);
  const camel = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k.replace(/_([a-z])/g, (_, c) => c.toUpperCase()), v]));
  const orgs = new Map(data.organisations.map((o) => [o.id, o]));
  const rows = data.campaigns.map((r) => { const { orgId, ...rest } = camel(r); return { ...rest, organisation: orgs.get(orgId) }; });
  const lists = { campaigns: rows, clashes: data.clashes.map((k) => ({ id: k.id, clashType: k.clash_type.toUpperCase(), campaignA: { id: k.campaign_a_id }, campaignB: { id: k.campaign_b_id } })) };
  const size = 3;
  const service = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const list = lists[url.pathname.split('/').at(-1)];
    const page = Number(url.searchParams.get('page') ?? 0);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ content: list.slice(page * size, (page + 1) * size), totalPages: Math.ceil(list.length / size), number: page }));
  });
  await new Promise((r) => service.listen(0, '127.0.0.1', r));
  const app = await up(null, { CALENDAR_SEARCH_URL: `http://127.0.0.1:${service.address().port}/api/campaigns` }, []);
  try {
    await app.sync.now();
    const { campaigns } = await (await fetch(`${app.base}/board`)).json();
    assert.equal(campaigns.length, 5);
    assert.ok(campaigns.every((c) => c.organisation));
    const view = (await app.ask('Any clashes in Kondoa?')).answer.views[0];
    assert.deepEqual([view.total, view.clashes.filter((k) => k.look === 'CAN_COMBINE').length], [3, 1]);
  } finally { await app.stop(); service.closeAllConnections(); service.close(); }
});

test('a campaign added a moment ago is in the answer, and a slow or stopped calendar does not hold the chat up', async () => {
  const calendar = await startTeamCalendar(sampleCalendar(TODAY));
  const look = { use: [['find_clashes', { place: 'Kondoa' }]] };
  const claude = script(look, 'Here are the clashes in Kondoa.', look, 'Here are the clashes in Kondoa.');
  const app = await up(claude, { CALENDAR_SEARCH_URL: calendar.url, CALENDAR_FRESH_SECONDS: '1' }, []);
  const total = async () => (await app.ask('Any clashes in Kondoa?')).answer.views[0].total;
  const older = () => new Promise((r) => { setTimeout(r, 1100); });
  try {
    await app.sync.now();
    assert.equal(await total(), 3);
    const reads = calendar.state.reads;
    assert.equal(await total(), 3);
    assert.deepEqual([claude.calls.length, calendar.state.reads], [2, reads]); // the same answer again: no Claude, no reading

    calendar.state.campaigns.push({ ...calendar.state.campaigns[0], id: 'new', name: 'Polio extra round', intervention: 'polio', external_id: 'HCM-NEW', district: 'Kondoa' });
    await older();
    assert.equal(await total(), 6);
    assert.equal(claude.calls.length, 4);

    calendar.state.down = ['campaigns'];
    await older();
    assert.equal(await total(), 6);

    Object.assign(calendar.state, { down: [], waitMs: 5000 });
    await older();
    const began = Date.now();
    assert.equal(await total(), 6);
    assert.ok(Date.now() - began < 4000);
    const again = Date.now();
    await total();
    assert.ok(Date.now() - again < 1000);
  } finally { calendar.state.waitMs = 0; await app.sync.now(); await app.stop(); await calendar.stop(); }
});
