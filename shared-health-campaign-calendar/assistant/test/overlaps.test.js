// The calendar's own score, check, history and counts, from its answers to the chat and to the usage page.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { scoreOf } from '../src/assistant/plan.js';
import { createCalendarService } from '../src/calendar-service.js';
import { up } from './helpers.js';

const TODAY = '2026-12-22';
const ms = (d) => Date.parse(`${d}T00:00:00Z`);
const days = (a, b) => Math.round((ms(b) - ms(a)) / 86400000);
const camp = (id, name, type, start, end, code, more = {}) => ({ id, sourceSystem: 'HCM', externalId: `x-${id}`, campaignName: name, projectType: type, campaignType: type, organisationName: 'WHO', hierarchyType: 'ADMIN', status: 'PLANNED', startDate: ms(start), endDate: ms(end) + 86399999, lastModifiedTime: ms('2026-11-01'), code, ...more });
const CAMPAIGNS = [
  camp('a', 'Measles first', 'MEASLES_RUBELLA', '2027-03-01', '2027-03-10', 'MZ_Z_QUELIMANE'), camp('b', 'Measles second', 'MEASLES_RUBELLA', '2027-03-04', '2027-03-12', 'MZ_Z_QUELIMANE', { sourceSystem: 'DHIS2', organisationName: 'Partner NGO' }),
  camp('c', 'Deworming', 'DEWORMING', '2027-03-18', '2027-03-22', 'MZ_Z_QUELIMANE'), camp('d', 'Polio one', 'POLIO', '2027-01-06', '2027-01-12', 'MZ_N_MOMA'), camp('e', 'Polio two', 'POLIO', '2027-01-20', '2027-01-25', 'MZ_N_MOMA', { organisationName: 'Partner NGO' }),
];
Object.assign(CAMPAIGNS[0], { stage: 'CONFIRMED', tags: ['global fund'], planUrl: 'https://plans.test/a', activities: [{ startDate: ms('2027-03-01'), endDate: ms('2027-03-03') + 86399999, what: 'House-to-house visits' }] });
Object.assign(CAMPAIGNS[1], { stage: 'PLANNED', planUrl: 'javascript:alert(1)', selfReported: true });
Object.assign(CAMPAIGNS[3], { seriesId: 'polio-27' });
const by = (id) => CAMPAIGNS.find((c) => c.id === id);
const flag = (id, a, b, more = {}) => ({ id, type: 'OVERLAP', status: 'OPEN', matchScore: 88, strength: 'STRONG', campaigns: [by(a), by(b)], reason: 'These two campaigns are in the same area on the same days (9 days: 4 Mar to 12 Mar 2027).', match: { sameType: true, sharedDays: 7, calculation: 'Place 40', suggestion: ['one', 'two'], moreRoomToChange: a, placePoints: 40, datesPoints: 17.5, typePoints: 30, shares: { [a]: { daysOverlapPct: 70, areasSharedPct: 100 }, [b]: { daysOverlapPct: 78, areasSharedPct: 100 } }, stages: { [a]: 'CONFIRMED', [b]: 'PLANNED' }, whereToChange: { [a]: 'HCM', [b]: 'its own platform' } }, allowedDecisions: ['MARK_CLASH', 'PROPOSE_COMBINE'], createdTime: ms('2026-12-10'), history: [{ action: 'FOUND', time: ms('2026-12-10'), toStatus: 'OPEN' }], ...more });
const state = {
  down: [], checks: 0, clashes: [
    flag('1', 'a', 'b'),
    flag('2', 'd', 'e', { matchScore: 78, strength: 'GOOD', gapDays: 8, reason: 'These two campaigns are in the same area, 7 days apart.', status: 'COMBINED', history: [{ action: 'FOUND', time: ms('2026-12-10'), toStatus: 'OPEN' }, { action: 'PROPOSE_COMBINE', time: ms('2026-12-12'), toStatus: 'COMBINE_PROPOSED', actedBy: 'amina@example.org', note: 'call Amina' }, { action: 'ACCEPT_COMBINE', time: ms('2026-12-14'), toStatus: 'COMBINED' }] }),
    flag('3', 'b', 'c', { status: 'RESOLVED', resolvedTime: ms('2026-12-15'), history: [{ action: 'FOUND', time: ms('2026-12-10') }, { action: 'AUTO_RESOLVED', time: ms('2026-12-15') }] }),
  ],
};
// The calendar's rule, written again from its description, so that the code under test is not its own judge.
function judge({ projectType, startDate, endDate, boundaries }) {
  const [s, e] = [startDate, endDate].map((t) => new Date(t).toISOString().slice(0, 10));
  return CAMPAIGNS.filter((c) => boundaries.some((b) => b.code === c.code)).flatMap((c) => {
    const [cs, ce] = [c.startDate, c.endDate].map((t) => new Date(t).toISOString().slice(0, 10));
    const shared = Math.max(0, days(s > cs ? s : cs, e < ce ? e : ce) + 1);
    const gap = shared ? 0 : days(e < ce ? e : ce, s > cs ? s : cs);
    const score = 40 + (shared ? (30 * shared) / (days(s, e) + days(cs, ce) + 2 - shared) : Math.max(1, 15 - gap)) + (projectType === c.projectType ? 30 : 0);
    return gap > 14 || score < 60 ? [] : [{ matchScore: Math.round(score), strength: score >= 80 ? 'STRONG' : 'GOOD', otherCampaign: c, reason: 'x', gapDays: gap || undefined, match: { sameType: projectType === c.projectType, gapDays: gap } }];
  });
}
const server = createServer(async (req, res) => {
  let body = '';
  for await (const part of req) body += part;
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const send = (x) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(x)); };
  if (state.down.some((d) => path.startsWith(d))) { res.statusCode = 503; return res.end(); }
  if (path === '/v1/campaign/_search') return send({ Campaigns: CAMPAIGNS, totalCount: CAMPAIGNS.length });
  if (path === '/v1/clash/_search') return send({ Clashes: state.clashes, totalCount: state.clashes.length });
  if (path === '/v1/clash/_check') { state.checks += 1; state.asked = JSON.parse(body).CampaignDetails; return send({ busyAreaNotices: state.busy ?? [], warningDetails: state.warnings ?? [], windowDays: 14, flagFromPct: 60, results: judge(state.asked) }); }
  if (path === '/v1/settings/_search') return send({ Settings: { flagFromPct: 60, strongFromPct: 80, windowDays: 14, checkBoundaryType: 'District', busyAreaCampaigns: 5, placeWeight: 40, datesWeight: 30, typeWeight: 30, appliesFrom: 'DEFAULT' } });
  if (path === '/v1/areas') return send({ Areas: [] });
  if (path === '/v1/telemetry/_summary' && state.small) return send({ calendarFileDownloads: 7, events: {}, smallCountsBelow: 5, suppressed: ['emailsSent', 'events.EMAIL_SENT', 'events.PARTNER_SIGNED_IN'] });
  if (path === '/v1/telemetry/_summary') return send(JSON.parse(body).country === 'default' ? { emailsSent: 5, calendarFileDownloads: 3, campaignsAdded: 2, campaignsUpdated: 1, events: { PARTNER_SIGNED_IN: 4 } } : {});
  if (path === '/v1/audit/_search') return send({ totalCount: 2 + (state.audit?.length ?? 0), AuditEntries: [...(state.audit ?? []), { entityId: 'b', action: 'UPDATED', actorKind: 'PARTNER', actorUserId: 'secret-user', time: ms('2026-12-16'), changes: { startDate: { from: 1, to: 2 } } }, { entityId: 'c', action: 'CREATED', actorKind: 'HCM', time: ms('2026-12-10'), changes: {} }] });
  if (path.endsWith('/history')) return send({ History: [{ kind: 'CAMPAIGN', time: ms('2026-12-16'), action: 'UPDATED', actorKind: 'PARTNER', changes: { startDate: { from: ms('2027-03-02'), to: ms('2027-03-04') }, planUrl: { from: 'a', to: 'b' } } }, { kind: 'FLAG', time: ms('2026-12-10'), action: 'FOUND', otherCampaignId: 'a', note: 'x' }] });
  const c = by(path.split('/').at(-1));
  return send({ areas: [], Boundaries: [{ code: 'MZ', type: 'Country' }, { code: c.code.split('_').slice(0, 2).join('_'), type: 'Province' }, { code: c.code, type: 'District' }] });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const app = await up(null, { ASSISTANT_TODAY: TODAY, HCM_TIME_ZONE: 'UTC', USAGE_PAGE: 'on', USAGE_KEY: 'code', CALENDAR_SERVICE_URL: `http://127.0.0.1:${server.address().port}`, CALENDAR_PUBLIC_URL: 'https://calendar.test/campaign-calendar' }, []);
after(async () => { await app.stop(); server.closeAllConnections(); server.close(); });
await app.sync.now();
const view = async (q) => (await app.ask(q)).answer.views[0];
const usage = app.base.replace('/assistant/v1', '/usage/v1');
const page = async (query = '') => (await fetch(`${usage}/overview${query}`, { headers: { 'X-Api-Key': 'code' } })).json();

test('overlaps are the calendar’s own: score, reason and state, with those that share no day', async () => {
  const v = await view('Any overlaps everywhere?');
  assert.deepEqual(v.clashes.map((k) => [k.score, k.strength, k.state, k.gapDays, k.start]), [[78, 'good', 'agreed', 8, null], [88, 'strong', 'open', 0, '2027-03-04']]);
  // Its sentence names other days than the campaigns have, so the days are written from the campaigns.
  assert.equal(v.clashes[1].reason, 'These two campaigns are in the same area on the same days (7 days: 4 March 2027 to 10 March 2027).');
  assert.equal(v.clashes[0].reason, 'These two campaigns are in the same area, 8 days apart.');
  assert.equal(v.clashes[1].easierToMove, 'Measles first');
  assert.equal((await view('Any overlaps in Moma?')).total, 1);
});
test('planned dates: the calendar’s check decides, also when no day is shared, and the free dates it names pass that check', async () => {
  const v = await view('Can we run measles 13 to 17 March 2027 in Quelimane?');
  assert.deepEqual([v.checkedBy, v.free, v.overlaps.map((o) => [o.name, o.score, o.gapDays])], ['calendar', false, [['Measles first', 82, 3], ['Measles second', 84, 1]].sort((a, b) => b[1] - a[1])]);
  assert.deepEqual([v.before, v.after], [{ start: '2027-02-10', end: '2027-02-14' }, { start: '2027-03-27', end: '2027-03-31' }]);
  assert.deepEqual([state.asked.projectType, state.asked.hierarchyType, state.asked.boundaries], ['MEASLES_RUBELLA', 'ADMIN', [{ code: 'MZ_Z_QUELIMANE', type: 'District' }, { code: 'MZ', type: 'Country' }, { code: 'MZ_Z', type: 'Province' }]]);
  const other = await view('Can we run cholera 18 to 22 March 2027 in Quelimane?');
  assert.deepEqual([other.free, other.overlaps.length, other.alsoHere.length], [false, 1, 0]);
  const wide = await view('Can we run cholera 1 to 2 March 2027 in Quelimane?');
  assert.deepEqual([wide.free, wide.alsoHere.map((r) => r.name)], [true, ['Measles first']]);
});
test('planned dates without a kind, or with the calendar’s check down: only days, and it says so', async () => {
  const before = state.checks;
  const v = await view('Can we run 13 to 17 March 2027 in Quelimane?');
  assert.deepEqual([v.checkedBy, v.free, state.checks], ['dates', true, before]);
  state.down = ['/v1/clash/_check'];
  try { assert.equal((await view('Can we run measles 5 to 9 March 2027 in Quelimane?')).checkedBy, 'dates'); } finally { state.down = []; }
});
test('free stretches keep their distance to the same kind of campaign', async () => {
  const v = await view('When is Quelimane free for 5 days of measles in March 2027?');
  assert.deepEqual([v.checkedBy, v.windows], ['calendar', [{ start: '2027-03-27', end: '2027-03-31', days: 5 }]]);
});
test('the sum used to look for days gives the calendar’s numbers', () => {
  const c = { start: '2027-03-01', end: '2027-03-10', areas: [{ placeKey: 'q' }] };
  const at = (from, to, same = true, keys = ['q']) => Math.round(scoreOf({ from, to, keys: new Set(keys) }, c, same));
  assert.deepEqual([at('2027-03-01', '2027-03-10'), at('2027-03-13', '2027-03-17'), at('2027-03-24', '2027-03-25'), at('2027-03-25', '2027-03-26'), at('2027-03-01', '2027-03-10', false), at('2027-03-01', '2027-03-10', true, ['q', 'r']), at('2027-03-01', '2027-03-02', true, ['z'])], [100, 82, 71, 0, 70, 100, 0]);
});
test('what happened to a campaign, and its calendar file: nobody’s name or note comes along', async () => {
  const tools = (await import('../src/assistant/tools.js')).createTools;
  const { listCampaigns, listFlags } = await import('../src/campaigns.js');
  const { run } = tools({ campaigns: () => listCampaigns(app.store), today: () => TODAY, flags: () => listFlags(app.store), service: app.sync.service, fileUrl: 'https://calendar.test/campaign-calendar' })();
  const { tell } = await run.campaign_history({ name: 'Measles second' });
  assert.deepEqual(tell.steps, [{ on: '16 December 2026', what: 'changed', by: 'the partner', changed: [{ field: 'startDate', from: '2 March 2027', to: '4 March 2027' }], alsoChanged: ['planUrl'] }, { on: '10 December 2026', what: 'an overlap was found', withCampaign: 'Measles first' }]);
  assert.equal(run.calendar_file({ place: 'Moma' }).links[0].url, 'https://calendar.test/campaign-calendar/v1/calendar/area.ics?area=MZ_N_MOMA');
  assert.equal(run.find_clashes({ decision: 'waiting' }).tell.totalClashes, 1);
  // One period for all overlaps is given only when every one of them shares days.
  const { tell: all } = run.find_clashes({});
  const apart = all.clashes.filter((k) => !k.where.some((w) => w.firstSharedDay)).length;
  assert.equal('firstSharedDayOfAll' in all, apart === 0 && all.totalClashes > 0);
  if (apart && apart < all.totalClashes) assert.match(all.whenInWords, /only close together/);
  assert.equal(run.busy_places({}).tell.busiest[0].campaigns, 3);
  assert.ok(!JSON.stringify([listFlags(app.store), await page()]).match(/amina|secret-user/i));
});
const openTools = async () => {
  const { createTools } = await import('../src/assistant/tools.js');
  const { listCampaigns, listChanges, listFlags } = await import('../src/campaigns.js');
  return createTools({ campaigns: () => listCampaigns(app.store), today: () => TODAY, flags: () => listFlags(app.store), service: app.sync.service, changes: (since) => listChanges(app.store, since), fileUrl: 'https://calendar.test/c' })().run;
};
test('one campaign in full: final dates, its steps, tags and a button to its plan, but never an unsafe address', async () => {
  const run = await openTools();
  const a = run.campaign_details({ name: 'Measles first' });
  assert.deepEqual([a.tell.dates, a.tell.tags, a.tell.whatHappens, a.links[0].url], ['confirmed', ['global fund'], [{ from: '1 March 2027', to: '3 March 2027', what: 'House-to-house visits' }], 'https://plans.test/a']);
  const b = run.campaign_details({ name: 'Measles second' });
  assert.deepEqual([b.tell.dates, b.links, b.tell.plan, b.tell.enteredBy], ['not final yet', undefined, undefined, 'the partner, by hand or from a file']);
  assert.ok(!JSON.stringify(await records()).includes('javascript:'));
});
test('campaigns by words in tags and steps, and by whether the dates are final', async () => {
  const run = await openTools();
  assert.deepEqual(run.find_campaigns({ words: 'Global Fund' }).tell.campaigns.map((c) => c.name), ['Measles first']);
  assert.equal(run.find_campaigns({ words: 'house visits' }).tell.total, 1);
  assert.deepEqual(run.find_campaigns({ words: 'unicorn' }).tell.tagsInCalendar, ['global fund']);
  assert.deepEqual(run.find_campaigns({ dates: 'planned' }).tell.campaigns.map((c) => c.name), ['Measles second']);
});
test('one overlap in full, and why two campaigns are not one', async () => {
  const run = await openTools();
  const { tell } = run.overlap_details({ first: 'Measles first', second: 'Measles second' });
  assert.equal(tell.overlapsNow, 1);
  assert.deepEqual(tell.overlaps[0].theTeamsCan, ['say that dates must move', 'offer to run together']);
  assert.deepEqual(tell.overlaps[0].eachCampaign[0], { name: 'Measles first', partOfItsDaysShared: '70%', partOfItsDistrictsShared: '100%', dates: 'confirmed', datesAreChangedIn: 'HCM' });
  assert.match(run.overlap_details({ first: 'Measles first', second: 'Polio one' }).tell.whyThereIsNone, /no district in common/);
  assert.match(run.overlap_details({ first: 'Measles first', second: 'Deworming' }).tell.whyThereIsNone, /8 days apart/);
  assert.equal(run.overlap_details({ first: 'Measles second', second: 'Deworming' }).tell.overlapsThatAreOver[0].howItEnded, 'they no longer meet: dates, places or status were changed');
  assert.match(run.overlap_details({ first: 'Deworming', second: 'Deworming' }).tell.problem, /same campaign/);
  assert.deepEqual(run.find_clashes({ decision: 'over' }).tell.byHowTheyEnded, { 'they no longer meet: dates, places or status were changed': 1 });
});
test('who is on the calendar, what is on day by day, and which districts are free', async () => {
  const run = await openTools();
  const orgs = run.organisations({}).tell;
  assert.deepEqual([orgs.organisations, orgs.list[0].name, orgs.list[0].campaigns, orgs.list[1].overlapsWaiting], [2, 'WHO', 3, 1]);
  assert.deepEqual(run.whats_on({ from: '2027-03-01', to: '2027-03-04' }).tell.days, [{ on: '1 March 2027', what: 'begins', campaign: 'Measles first' }, { on: '1 March 2027', what: 'House-to-house visits', until: '3 March 2027', campaign: 'Measles first' }, { on: '4 March 2027', what: 'begins', campaign: 'Measles second' }]);
  assert.match(run.whats_on({ from: '2027-01-08', to: '2027-01-09' }).tell.note, /run through it/);
  const free = await run.free_places({ from: '2027-01-08', to: '2027-01-09' });
  assert.deepEqual([free.tell.free, free.tell.taken.map((d) => d.district)], [['Quelimane'], ['Moma']]);
  // The same type keeps its distance: 14 days before Polio one begins, Moma is taken for polio and free for others.
  assert.equal((await run.free_places({ from: '2026-12-24', to: '2026-12-25', type: 'polio' })).tell.freeDistricts, 1);
  assert.equal((await run.free_places({ from: '2026-12-24', to: '2026-12-25', type: 'cholera' })).tell.freeDistricts, 2);
});
test('the rules in numbers, crowded months and a plan that may already be there', async () => {
  const run = await openTools();
  const { tell } = await run.overlap_rules({});
  assert.deepEqual([tell.overlapFromScore, tell.strongFromScore, tell.mostDaysApart, tell.aPlaceIsCrowdedFrom], [60, 80, 14, '5 campaigns in one month']);
  state.busy = [{ areaName: 'MZ / Z / Quelimane', month: '2027-03', campaigns: 6, campaignNames: ['Planned dates', 'Measles first'] }];
  state.warnings = [{ code: 'POSSIBLE_DUPLICATE', params: { otherCampaignName: 'Measles first' } }, { code: 'AREA_NOTE', message: 'x' }];
  try {
    const r = await run.check_dates({ place: 'Quelimane', type: 'measles', from: '2027-03-01', to: '2027-03-10' });
    assert.deepEqual([r.tell.crowdedMonths.places, r.tell.mayAlreadyBeInTheCalendar], [[{ place: 'Quelimane', month: 'March 2027', campaigns: 6 }], ['Measles first']]);
  } finally { state.busy = []; state.warnings = []; }
});
test('what changed comes from the calendar’s own list, with who changed it; without that list, from what was noticed here', async () => {
  const run = await openTools();
  const { tell } = await run.what_changed({ since: '2026-12-10' });
  assert.deepEqual(tell.changes.map((c) => [c.campaign, c.what, c.by]), [['Measles second', 'moved', 'the partner'], ['Deworming', 'added', 'HCM']]);
  state.down = ['/v1/audit'];
  try { assert.equal((await run.what_changed({ since: '2026-12-10' })).tell.total, 0); } finally { state.down = []; }
});
test('a calendar link for one kind of campaign, only when the calendar has it', async () => {
  const run = await openTools();
  assert.equal(run.calendar_file({ type: 'polio' }).links[0].url, 'https://calendar.test/c/v1/calendar/campaigns.ics?projectTypes=POLIO');
  const old = app.sync.service.hasFilteredFile;
  app.sync.service.hasFilteredFile = () => false;
  try { assert.match(run.calendar_file({ type: 'polio' }).tell.problem, /not for one kind/); } finally { app.sync.service.hasFilteredFile = old; }
});
test('without AI: organisations, a campaign by its name, and why two overlap', async () => {
  const say = async (q) => (await app.ask(q)).answer.text;
  assert.match(await say('Which organisations are on the calendar?'), /2 organisations.*WHO \(3\)/);
  assert.match(await say('Why do Measles first and Measles second overlap?'), /Score 88 of 100: strong\. No decision yet/);
  assert.match(await say('Do Measles first and Polio one overlap?'), /no district in common/);
  assert.match(await say('Tell me about Measles second'), /4 March 2027 to 12 March 2027 .*not final yet/);
  assert.match(await say('Which districts are free 8 to 9 January 2027?'), /1 of 2 districts is free.*Quelimane/);
});
test('usage page: how early overlaps are found, how complete entries are, crowded places, and a choice by region or stage', async () => {
  const o = await page();
  assert.deepEqual([o.overlaps.byKind, o.overlaps.canStillMove, o.overlaps.beginsIn.map((x) => x.count)], [{ sameType: 1, otherType: 0, sharedDays: 1, onlyClose: 0 }, 1, [0, 0, 0, 1]]);
  assert.deepEqual(o.content.complete, { of: 5, finalDates: 1, organisation: 5, plan: 1, steps: 1, tags: 1 });
  assert.deepEqual([o.content.byMonth[3].campaigns, o.content.load.places[0].place, o.content.load.places[0].months[3], o.content.load.places[0].crowdedFrom], [3, 'Quelimane, Z', 3, 5]);
  assert.deepEqual([o.partners.changedBy, o.partners.whatChanged], [[{ name: 'HCM', count: 1 }, { name: 'partners', count: 1 }], [{ name: 'dates', count: 1 }]]);
  assert.equal((await page('?stage=confirmed')).content.campaigns, 1);
  assert.equal((await page('?region=N')).content.campaigns, 2);
  assert.equal((await page('?q=global%20fund')).content.campaigns, 1);
  const r = await records();
  assert.deepEqual([r.overlaps.find((k) => k.state === 'open').shares[0], r.campaigns.find((c) => c.pageId === 'a').steps[0].end, r.places.length], [{ days: 70, areas: 100 }, '2027-03-03', 2]);
});
test('without AI: this week, the rules, and dates that are not final need no place', async () => {
  assert.match((await app.ask('What happens this week?')).answer.text, /^In the whole calendar, from /);
  assert.match((await app.ask('How are overlaps worked out?')).answer.text, /Points: same places 40, same days 30, same type 30/);
  assert.match((await app.ask('Which campaigns are not confirmed?')).answer.text, /not yet confirmed campaign/);
});
test('usage page: findings join several numbers, say who has to talk, and are left out when there is nothing to say', async () => {
  const o = await page();
  assert.deepEqual(o.decide.byWhen.map((x) => x.count), [0, 0, 1]);
  assert.deepEqual([o.decide.rows[0].when, o.decide.rows[0].districtDays, o.decide.rows[0].canStillMove], ['later', 7, [{ name: 'Measles second', organisation: 'Partner NGO', changedIn: 'its own platform' }]]);
  assert.deepEqual([o.decide.teams.map((t) => [t.a, t.b, t.open, t.longestWaitDays]), o.decide.typePairs[0].name], [[['Partner NGO', 'WHO', 1, 12]], 'Measles + Measles']);
  assert.deepEqual(o.findings.map((f) => f.id), ['crowded_place', 'difference']);
  assert.deepEqual([o.findings[0].month, o.findings[0].campaigns, o.findings[0].organisations, o.findings[0].openOverlaps], ['2027-03', 3, 2, 1]);
  assert.deepEqual((await page('?type=Nothing')).findings, []);
});
test('usage page: a pair that ran together stays settled after a campaign has ended', async () => {
  const kept = state.clashes[1];
  state.clashes[1] = { ...kept, status: 'ENDED', history: [...kept.history, { action: 'ENDED', time: ms('2026-12-21'), toStatus: 'ENDED' }] };
  try {
    await app.sync.now();
    const { impact, overlaps } = await page('?days=90&q=polio');
    assert.deepEqual([impact.withCalendar.settled, impact.runTogether, overlaps.agreed.now], [1, 1, 1]);
  } finally { state.clashes[1] = kept; await app.sync.now(); }
});
test('an overlap the calendar reads as ended, with no ended step written down yet, still says a campaign ended', async () => {
  const kept = state.clashes[1];
  state.clashes[1] = { ...kept, status: 'ENDED', resolvedTime: null, history: kept.history.filter((h) => h.action === 'FOUND') };
  try {
    const c = (await createCalendarService({ url: `http://127.0.0.1:${server.address().port}` }).clashes())[1];
    assert.deepEqual([c.closed, c.detail.steps.at(-1).what], [true, 'ENDED']);
  } finally { state.clashes[1] = kept; }
});
test('usage page: the calendar’s counts, what was decided and when, and the same period before', async () => {
  const o = await page();
  assert.deepEqual([o.decide.open, o.decide.firstInDays, o.decide.rows[0].score, o.decide.rows[0].waitingDays], [1, 72, 88, 12]);
  assert.deepEqual([o.overlaps.found, o.overlaps.decided, o.overlaps.agreed, o.overlaps.closedByItself, o.overlaps.medianDaysToDecide], [{ now: 3, before: 0 }, { now: 1, before: 0 }, { now: 1, before: 0 }, { now: 1, before: 0 }, 4]);
  assert.deepEqual([o.reach.emailsSent.now, o.partners.signedIn.now, o.partners.active.now, o.partners.datesMoved.now, o.partners.outsideHcm], [5, 4, 2, 1, { count: 1, of: 5 }]);
  assert.deepEqual(o.health.notCheckedLately.map((c) => c.name), ['Polio one', 'Polio two']);
  assert.ok(o.recent.some((r) => r.what === 'moved' && r.by === 'partner') && o.recent.some((r) => r.what === 'decided'));
  assert.equal((await fetch(`${usage}/overview`)).status, 401);
  assert.equal((await fetch(`${usage}/overview?days=5`, { headers: { 'X-Api-Key': 'code' } })).status, 400);
});
const records = async (query = '') => (await fetch(`${usage}/records${query}`, { headers: { 'X-Api-Key': 'code' } })).json();
test('usage page: a choice narrows every number it can, and says which it cannot', async () => {
  const o = await page('?organisation=Partner%20NGO&strength=strong');
  assert.deepEqual([o.decide.open, o.content.campaigns, o.overlaps.found.now, o.filters.ignoredBy], [1, 1, 2, ['website', 'questions', 'reach', 'activity']]);
  assert.deepEqual(o.filters.choices.organisation.map((c) => [c.value, c.count]), [['WHO', 3], ['Partner NGO', 2]]);
  assert.equal((await page('?q=moma')).content.campaigns, 2);
  assert.equal((await page('?q=MOMA%20two')).content.campaigns, 1);
  assert.deepEqual([(await page('?type=Nothing')).content.campaigns, (await page('?type=Nothing')).decide.open], [0, 0]);
  assert.equal((await page('?country=none')).reach.emailsSent.now, 5);
  for (const bad of [`?q=${'x'.repeat(301)}`, '?type=a&type=b']) assert.equal((await fetch(`${usage}/overview${bad}`, { headers: { 'X-Api-Key': 'code' } })).status, 400);
});
test('usage page: with and without the calendar, and an overlap that closed for no known reason is no success', async () => {
  const { impact: i, combine, countries, trend } = await page();
  assert.deepEqual([i.withCalendar, i.withoutCalendar], [{ waiting: 1, settled: 1, wentAhead: 0, closed: 1 }, { waiting: 2, wentAhead: 0, closed: 1 }]);
  assert.deepEqual([i.runTogether, i.datesMoved, i.closedForUnknownReason, i.days.length], [1, 0, 1, 30]);
  assert.deepEqual([combine.offered.now, combine.accepted.now, combine.declined.now], [1, 1, 0]);
  assert.deepEqual([countries[0].name, countries[0].campaigns, countries[0].rules.flagFrom], ['Country not given', 5, 60]);
  assert.deepEqual([trend.length, trend.at(-1).to, trend.reduce((n, t) => n + t.found, 0), trend.reduce((n, t) => n + t.decided, 0)], [6, '2026-12-22', 3, 1]);
});
test('usage page: every campaign and overlap behind the numbers, also closed ones, without a person’s name or note', async () => {
  const r = await records();
  assert.deepEqual([r.campaigns.length, r.overlaps.length, r.organisations.length, r.cutShort], [5, 3, 2, false]);
  const agreed = r.overlaps.find((o) => o.state === 'agreed');
  assert.deepEqual([agreed.withCalendar, agreed.withoutCalendar, agreed.how, agreed.steps.map((x) => x.what)], ['settled', 'waiting', 'run together', ['found', 'one team offered to run together', 'both run together']]);
  assert.equal(r.campaigns.find((c) => c.pageId === 'a').openOverlaps, 1);
  assert.ok(!JSON.stringify(r).match(/amina|secret-user/i));
  assert.equal((await fetch(`${usage}/records`)).status, 401);
});
test('usage page: small counts the calendar leaves out are said to be missing, not shown as 0', async () => {
  assert.equal((await page()).smallBelow, null);
  state.small = true;
  try {
    app.usage.overview.forget();
    const o = await page('?days=30');
    assert.deepEqual([o.smallBelow, o.reach.calendarFiles.now > 0], [5, true]);
    assert.ok(o.countries.filter((c) => c.reach).every((c) => c.reach.emailsSent === null && c.reach.subscribed === 0));
  } finally { state.small = false; app.usage.overview.forget(); }
});
test('usage page: a visits report is shown only when its address is set, and only that address may be framed', async () => {
  const plain = await fetch(`${usage}/overview`, { headers: { 'X-Api-Key': 'code' } });
  assert.equal((await plain.json()).report, null);
  assert.doesNotMatch(plain.headers.get('content-security-policy'), /frame-src/);
  const env = { USAGE_PAGE: 'on', USAGE_KEY: 'code', USAGE_REPORT_URL: 'https://reports.test/embed/reporting/1' };
  const other = await up(null, env);
  try {
    const res = await fetch(`${other.base.replace('/assistant/v1', '/usage/v1')}/overview`, { headers: { 'X-Api-Key': 'code' } });
    assert.equal((await res.json()).report, env.USAGE_REPORT_URL);
    assert.match(res.headers.get('content-security-policy'), /frame-src https:\/\/reports\.test;/);
    assert.equal((await fetch(`${other.base.replace('/assistant/v1', '/usage/v1')}/overview`)).status, 401);
  } finally { await other.stop(); }
});
test('usage page: a part that cannot be read is null and named, the rest is there', async () => {
  state.down = ['/v1/telemetry', '/v1/audit'];
  try {
    const o = await page('?days=7');
    assert.deepEqual([o.missing.sort(), o.reach.emailsSent, o.partners.active, o.decide.open], [['changes', 'reach', 'website'], null, null, 1]);
  } finally { state.down = []; }
});
test('website events: only known ones are counted, and nothing about a person is kept', async () => {
  const send = (events) => fetch(`${usage}/website`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ events }) }).then((r) => r.status);
  assert.equal((await page('?days=90')).website, null);
  assert.equal(await send('x'), 400);
  assert.equal(await send(Array(101).fill({ name: 'page_view' })), 400);
  assert.equal(await send([{ name: 'page_view', params: { page_path: '/secret' }, ts: 'x', path: '/secret' }, { name: 'campaign_viewed', params: { campaign_id: 'a' } }, { name: 'campaign_viewed', params: { campaign_id: 'gone' } }, { name: 'filter_applied', params: { filter_value: 'hcm,dhis2' } }, { name: 'filter_applied', params: { filter_value: '<b>me@x.org' } }, { name: 'constructor' }, null]), 204);
  app.usage.overview.forget();
  const { website: w } = await page();
  assert.deepEqual([w.pageViews, w.campaignsOpened.now, w.filtersUsed.now, w.opened, w.filters.map((f) => f.name)], [{ now: 1, before: 0 }, 2, 2, [{ name: 'Measles first', count: 1 }], ['DHIS2', 'HCM']]);
  assert.equal(w.days.length, 30);
  assert.ok(!JSON.stringify(app.store.all('SELECT * FROM usage_website')).match(/secret|me@x/));
});
test('usage page: campaigns changed or deleted to deliver them together are counted, in any language of the website', async () => {
  const entry = (action, reason) => ({ entityId: action === 'DELETED' ? 'gone' : 'b', action, actorKind: 'PARTNER', time: ms('2026-12-17'), changes: { status: { from: 'PLANNED', to: null }, ...(reason && { reason }) } });
  state.audit = [entry('UPDATED', 'Delivering it together with another campaign. Found the other campaign on DIGIT Campaign Calendar: Yes'), entry('DELETED', 'Mise en œuvre conjointe avec une autre campagne. x'), entry('UPDATED', 'Our plans changed'), entry('UPDATED')];
  // The figures of a period are kept for a few seconds: this one waits for fresh ones.
  const real = Date.now;
  Date.now = () => real() + 60000;
  try {
    const o = await page('?days=7');
    assert.equal(o.combine.saidTogether.now, 2);
    assert.ok(!o.partners.whatChanged.some((x) => x.name === 'other'));
  } finally { Date.now = real; delete state.audit; }
});
