// When one round of a medicine waits, the rounds after it wait too.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { laterRounds, roundsKey } from '../src/assistant/rounds.js';
import { up } from './helpers.js';

const TODAY = '2026-12-22';
const four = [['2027-02-01', '2027-02-05'], ['2027-03-01', '2027-03-05'], ['2027-03-29', '2027-04-02'], ['2027-04-26', '2027-04-30']].map(([start, end]) => ({ start, end }));
const moved = (r) => r?.moved.map((x) => [x.round, x.planned, x.start, x.late]) ?? null;

test('a published case: Bauchi 2022, round 2 began five days late and the later rounds did too', () => {
  const plan = [['2022-07-02', '2022-07-05'], ['2022-07-30', '2022-08-02'], ['2022-08-27', '2022-08-30'], ['2022-09-24', '2022-09-27']].map(([start, end]) => ({ start, end }));
  assert.deepEqual(moved(laterRounds(plan, { start: '2022-07-30', end: '2022-08-03' }, 28, '2022-06-01')), [[2, '2022-07-30', '2022-08-04', 5], [3, '2022-08-27', '2022-09-01', 5], [4, '2022-09-24', '2022-09-29', 5]]);
});
test('rounds: free days move nothing, slack takes up a delay, a round that has begun stays', () => {
  assert.deepEqual(moved(laterRounds(four, { start: '2027-03-01', end: '2027-03-04' }, 28, TODAY)), [[2, '2027-03-01', '2027-03-05', 4], [3, '2027-03-29', '2027-04-02', 4], [4, '2027-04-26', '2027-04-30', 4]]);
  assert.equal(laterRounds(four, { start: '2027-03-06', end: '2027-03-09' }, 28, TODAY), null);
  assert.deepEqual(moved(laterRounds([four[0], four[1], { start: '2027-04-20', end: '2027-04-24' }], { start: '2027-03-01', end: '2027-03-04' }, 28, TODAY)), [[2, '2027-03-01', '2027-03-05', 4]]);
  assert.equal(laterRounds(four, { start: '2027-03-01', end: '2027-03-04' }, 28, '2027-03-02'), null);
  assert.deepEqual(moved(laterRounds([...four].reverse(), { start: '2027-04-26', end: '2027-04-27' }, 28, TODAY)), [[4, '2027-04-26', '2027-04-28', 2]]);
  // A campaign so long that a moved round would land on it again.
  assert.equal(laterRounds(four, { start: '2027-02-01', end: '2027-03-30' }, 28, TODAY).moved[1].start, '2027-04-28');
});
test('rounds: numbers come from the names, and a plan tighter than the usual days keeps its own distance', () => {
  const named = [{ name: 'SMC cycle 1', ...four[0] }, { name: 'SMC cycle 3', ...four[2] }, { name: 'SMC cycle 4', ...four[3] }];
  assert.deepEqual(moved(laterRounds(named, { start: '2027-03-29', end: '2027-03-30' }, 28, TODAY)).map((x) => x[0]), [3, 4]);
  assert.equal(laterRounds(named.map((r) => ({ ...r, name: 'SMC cycle 1' })), { start: '2027-03-29', end: '2027-03-30' }, 28, TODAY).hit, 2);
  const tight = laterRounds([['2027-02-01', '2027-02-05'], ['2027-02-27', '2027-03-03'], ['2027-03-25', '2027-03-29']].map(([start, end]) => ({ start, end })), { start: '2027-02-27', end: '2027-02-28' }, 28, TODAY);
  assert.deepEqual([tight.apart, ...moved(tight).map((x) => x[3])], [null, 2, 2]);
});
test('rounds added one by one are matched by name, kind and organisation', () => {
  const key = (name, more) => roundsKey({ name, type: 'SMC', organisation: 'Ministry', ...more });
  assert.equal(key('Malaria medicine Bauchi, round 2'), key('Malaria medicine Bauchi round 3'));
  assert.equal(key('CPS Kayes tournée 1'), key('CPS Kayes, Tournée 4'));
  assert.notEqual(key('Malaria medicine Bauchi round 2'), key('Malaria medicine Kano round 2'));
  assert.notEqual(key('SMC round 1'), key('SMC round 1', { organisation: 'Another' }));
  assert.equal(key('Malaria medicine Bauchi'), null);
  assert.equal(key('SMC round 1', { organisation: null }), null);
});

const ms = (d) => Date.parse(`${d}T00:00:00Z`);
const camp = (id, name, type, { start, end }, code, more = {}) => ({ id, sourceSystem: 'HCM', externalId: `x-${id}`, campaignName: name, projectType: type, campaignType: type, organisationName: 'Health ministry', hierarchyType: 'ADMIN', status: 'PLANNED', startDate: ms(start), endDate: ms(end) + 86399999, lastModifiedTime: 1, code, ...more });
const CAMPAIGNS = [
  ...four.map((r, i) => camp(`r${i + 1}`, `Malaria medicine round ${i + 1}`, 'SMC', r, 'MZ_N_MOMA', { seriesId: 'smc-27' })),
  // Added one by one in the form, which has no series.
  ...[0, 1, 2].map((i) => camp(`n${i + 1}`, `Malaria medicine Mossuril, round ${i + 1}`, 'SMC', four[i], 'MZ_N_MOSSURIL')),
  camp('long', 'Malaria medicine 2027', 'SMC', { start: '2027-02-01', end: '2027-04-30' }, 'MZ_N_ANGOCHE'),
];
let flagged = true;
let asked = null;
const server = createServer(async (req, res) => {
  let body = '';
  for await (const part of req) body += part;
  const path = new URL(req.url, 'http://x').pathname;
  const send = (x) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(x)); };
  if (path === '/v1/campaign/_search') return send({ Campaigns: CAMPAIGNS, totalCount: CAMPAIGNS.length });
  if (path === '/v1/clash/_search') return send({ Clashes: [], totalCount: 0 });
  if (path === '/v1/clash/_check') {
    const d = JSON.parse(body).CampaignDetails;
    asked = d.boundaries.map((b) => b.code).sort();
    const hit = CAMPAIGNS.filter((c) => c.seriesId && d.boundaries.some((b) => b.code === c.code) && d.startDate <= c.endDate && c.startDate <= d.endDate);
    return send({ windowDays: 14, flagFromPct: 60, results: flagged ? hit.map((c) => ({ matchScore: 64, strength: 'GOOD', otherCampaign: c, reason: 'x', match: { sameType: false, gapDays: 0 } })) : [] });
  }
  if (path === '/v1/areas') return send({ Areas: [] });
  const c = CAMPAIGNS.find((x) => x.id === path.split('/').at(-1));
  if (!c) { res.statusCode = 404; return res.end(); }
  return send({ areas: [], Boundaries: [{ code: 'MZ', type: 'Country' }, { code: 'MZ_N', type: 'Province' }, { code: c.code, type: 'District' }] });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const app = await up(null, { ASSISTANT_TODAY: TODAY, HCM_TIME_ZONE: 'UTC', CALENDAR_SERVICE_URL: `http://127.0.0.1:${server.address().port}` }, []);
after(async () => { await app.stop(); server.closeAllConnections(); server.close(); });
await app.sync.now();

test('polio on the days of round 2: the answer names the round, what would follow and dates that move nothing', async () => {
  for (const seen of [true, false]) {
    flagged = seen;
    const { answer } = await app.ask('Can we run polio 1 to 4 March 2027 in Moma?');
    assert.deepEqual([asked, answer.views[0].alsoHere], [['MZ', 'MZ_N', 'MZ_N_MOMA'], []]);
    const v = answer.views[0];
    assert.match(answer.text, /round 2 .* If that team waits, 3 rounds start later/);
    assert.deepEqual([v.free, v.moves.length, v.moves[0].hit, v.moves[0].moved.map((r) => r.start)], [false, 1, 2, ['2027-03-05', '2027-04-02', '2027-04-30']]);
    assert.deepEqual([v.before, v.after], [{ start: '2027-02-25', end: '2027-02-28' }, { start: '2027-03-06', end: '2027-03-09' }]);
  }
});
test('rounds that partners added one by one, without a series, are found by their names', async () => {
  const v = (await app.ask('Can we run polio 1 to 4 March 2027 in Mossuril?')).answer.views[0];
  assert.deepEqual([v.moves.length, v.moves[0].hit, v.moves[0].rounds, v.moves[0].moved.map((r) => r.start)], [1, 2, 3, ['2027-03-05', '2027-04-02']]);
});
test('nothing is said about rounds on free days, for the same medicine, or when the rounds are not in the calendar', async () => {
  assert.equal((await app.ask('Can we run a campaign 1 to 4 March 2027 in Moma?')).answer.views[0].moves[0].hit, 2);
  for (const q of ['Can we run polio 6 to 9 March 2027 in Moma?', 'Can we run SMC 1 to 4 March 2027 in Moma?', 'Can we run polio 1 to 4 March 2027 in Angoche?']) assert.deepEqual((await app.ask(q)).answer.views[0].moves, [], q);
});
