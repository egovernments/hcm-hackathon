// A made-up calendar service: the answers campaign-calendar-service would give, with ten weeks behind it. Days are counted from today.
// It runs in the demo server (calendar-server.js) and inside the copy without a server (make-preview.js), so it uses nothing of Node.
import { addDays, dayPicked, daysBetween } from '../src/dates.js';

export const ZONE = 'Africa/Lagos';
const HOUR = 3600000;
const NAMES = {
  Nigeria: { Plateau: ['Kanam', 'Wase', 'Jos North', 'Mangu', 'Pankshin', 'Shendam', 'Barkin Ladi'], Bauchi: ['Toro', 'Ningi', 'Dass'] },
  Mozambique: { Gaza: ['Chibuto', 'Xai-Xai', 'Chókwè', 'Guijá'] },
};
const [MIN, NGO, PRO, WOM, REL, ISL] = ['State health ministry', 'Partner NGO', 'Provincial health office', 'Women’s health partner', 'Relief partner', 'Island health group'];
// name, type, organisation (HCM names none), source, first day, last day, districts, added so many days ago
const LIST = [
  ['Malaria medicine, first cycle', 'SMC', null, 'HCM', -6, 2, ['Kanam', 'Wase'], 60],
  ['Yellow fever catch-up', 'YELLOW_FEVER', null, 'HCM', -2, 9, ['Jos North'], 48],
  ['Bednets before the rains', 'BEDNET', null, 'HCM', 20, 29, ['Kanam', 'Wase'], 44],
  ['Bednets for new mothers', 'BEDNET', WOM, 'COMMCARE', 24, 33, ['Wase'], 21],
  ['Measles catch-up round', 'MEASLES_RUBELLA', null, 'HCM', 24, 30, ['Kanam', 'Toro'], 40],
  ['Measles follow-up', 'MEASLES_RUBELLA', MIN, 'DHIS2', 27, 33, ['Kanam', 'Toro', 'Ningi'], 12],
  ['Polio round 1', 'POLIO', null, 'HCM', 38, 42, ['Kanam', 'Wase', 'Jos North'], 37],
  ['Polio house to house', 'POLIO', NGO, 'PAPER', 39, 43, ['Kanam', 'Wase', 'Jos North'], 9],
  ['Malaria medicine for children', 'SMC', null, 'HCM', 60, 64, ['Toro', 'Kanam'], 30],
  ['School deworming days', 'DEWORMING', NGO, 'PAPER', 12, 16, ['Jos North', 'Mangu'], 26],
  ['Vitamin A week', 'VITAMIN_A', MIN, 'DHIS2', 12, 17, ['Jos North', 'Mangu'], 6],
  ['Polio round, Gaza province', 'POLIO', PRO, 'DHIS2', 8, 13, ['Chibuto', 'Xai-Xai'], 34],
  ['Polio drops in the camps', 'POLIO', REL, 'PAPER', 15, 19, ['Chibuto', 'Xai-Xai'], 11],
  ['Bednets after the floods', 'BEDNET', REL, 'PAPER', 15, 28, ['Chibuto'], 24],
  ['Bednets, coast', 'BEDNET', PRO, 'DHIS2', 22, 30, ['Chibuto', 'Xai-Xai'], 4],
  ['Cholera vaccine, coast', 'CHOLERA', ISL, 'CSV', 55, 60, ['Xai-Xai'], 3],
  ['Bednets, Jos', 'BEDNET', null, 'HCM', 70, 80, ['Jos North'], 33],
];
// Overlaps whose story has a second half: found so many days ago, first day, days in common, what became of it, so many days ago,
// the two campaigns (name, organisation, source), their type, districts.
const PAST = [
  [68, -38, 4, 'moved', 56, ['Malaria medicine, cycle 1', null, 'HCM'], ['Malaria medicine, villages', NGO, 'PAPER'], 'SMC', ['Mangu', 'Wase']],
  [66, -57, 5, null, 0, ['Bednets, first wave', null, 'HCM'], ['Bednets from clinics', NGO, 'PAPER'], 'BEDNET', ['Toro']],
  [60, -36, 3, 'together', 45, ['Deworming, schools', MIN, 'DHIS2'], ['Deworming, villages', NGO, 'PAPER'], 'DEWORMING', ['Pankshin']],
  [57, -44, 2, null, 0, ['Measles mop-up', MIN, 'DHIS2'], ['Measles, second dose', null, 'HCM'], 'MEASLES_RUBELLA', ['Kanam']],
  [52, -18, 6, 'moved', 43, ['Polio round, inland', PRO, 'DHIS2'], ['Polio on the farms', REL, 'PAPER'], 'POLIO', ['Guijá', 'Chókwè']],
  [47, -19, 4, 'moved', 27, ['Vitamin A, mothers', WOM, 'COMMCARE'], ['Vitamin A, clinics', MIN, 'DHIS2'], 'VITAMIN_A', ['Shendam', 'Pankshin', 'Barkin Ladi']],
  [41, -3, 3, 'cancelled', 33, ['River blindness medicine', null, 'HCM'], ['River blindness, camps', NGO, 'PAPER'], 'NTD_ONCHO', ['Ningi']],
  [38, -7, 5, 'moved', 27, ['Bednets, second wave', null, 'HCM'], ['Bednets, schools', MIN, 'DHIS2'], 'BEDNET', ['Barkin Ladi', 'Mangu']],
  [33, 7, 4, 'together', 27, ['Vitamin A in the camps', REL, 'PAPER'], ['Vitamin A, inland', PRO, 'DHIS2'], 'VITAMIN_A', ['Chókwè']],
  [20, 35, 5, 'places', 12, ['Deworming, Bauchi', MIN, 'DHIS2'], ['Deworming days, Dass', NGO, 'PAPER'], 'DEWORMING', ['Dass']],
  [14, 50, 6, 'moved', 6, ['Measles, south', null, 'HCM'], ['Measles, outreach', WOM, 'COMMCARE'], 'MEASLES_RUBELLA', ['Shendam']],
];
// What a team can add to its campaign: whether the dates are final, tags, a plan, rounds of one series, and the steps inside it.
const MORE = {
  'Polio house to house': { tags: ['polio', 'outreach'], plan: 'https://example.org/plans/polio-house-to-house', steps: [[39, 40, 'Vaccination at health centres'], [41, 43, 'House-to-house visits']] },
  'Measles follow-up': { tags: ['immunisation'], plan: 'https://example.org/plans/measles-follow-up', steps: [[27, 29, 'Schools'], [30, 32, 'Villages'], [33, 33, 'Children who were missed']] },
  'Bednets after the floods': { tags: ['flood response', 'malaria'], steps: [[15, 18, 'Counting households'], [19, 28, 'Handing out nets']] },
  'School deworming days': { tags: ['schools'] }, 'Vitamin A week': { tags: ['nutrition'], final: true }, 'Polio round 1': { tags: ['polio'] }, 'Bednets, coast': { final: true }, 'Bednets for new mothers': { tags: ['malaria', 'mothers'] },
  'Malaria medicine, first cycle': { series: 'smc-2027' }, 'Malaria medicine for children': { series: 'smc-2027' },
};
const CAN = { OPEN: ['MARK_CLASH', 'PROPOSE_COMBINE'], COMBINE_PROPOSED: ['ACCEPT_COMBINE', 'DECLINE_COMBINE', 'MARK_CLASH'], CONFIRMED_CLASH: ['PROPOSE_COMBINE'] };
const AREAS = Object.entries(NAMES).flatMap(([country, regions]) => Object.entries(regions).flatMap(([region, list]) => list.map((name) => ({ name, region, country, key: [country, region, name].join('/').toLowerCase() }))));
const areaOf = (name) => AREAS.find((a) => a.name === name);
const uuid = (n) => `5a3b1e00-0000-4000-8000-${String(n).padStart(12, '0')}`;

// The calendar's rule: 40 for the place, 30 for the days, 30 for the same type. From 60 it is an overlap, from 80 a strong one.
export function judge(a, b) {
  const shared = a.areas.filter((k) => b.areas.includes(k));
  if (!shared.length) return null;
  const together = new Set([...a.areas, ...b.areas]).size;
  const smaller = Math.min(a.areas.length, b.areas.length);
  const [from, to] = [a.start > b.start ? a.start : b.start, a.end < b.end ? a.end : b.end];
  const sharedDays = Math.max(0, daysBetween(from, to) + 1);
  const gapDays = sharedDays ? 0 : daysBetween(to, from);
  if (gapDays > 14) return null;
  const all = daysBetween(a.start, a.end) + daysBetween(b.start, b.end) + 2 - sharedDays;
  const part = (n, of) => Math.round((100 * n) / of);
  const share = (c) => ({ daysOverlapPct: part(sharedDays, daysBetween(c.start, c.end) + 1), areasSharedPct: part(shared.length, c.areas.length) });
  const parts = { place: (40 * shared.length) / smaller, dates: sharedDays ? (30 * sharedDays) / all : Math.max(1, 15 - gapDays), type: a.type === b.type ? 30 : 0 };
  const exact = parts.place + parts.dates + parts.type;
  if (exact < 60) return null;
  const two = (n) => Math.round(n * 100) / 100;
  const day = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return {
    matchScore: Math.round(exact), strength: exact >= 80 ? 'STRONG' : 'GOOD', gapDays: gapDays || null,
    reason: sharedDays ? `These two campaigns are in the same area on the same days (${sharedDays} days: ${day(from)} to ${day(to)} ${to.slice(0, 4)}).` : `These two campaigns are in the same area, ${gapDays} days apart.`,
    overlap: sharedDays ? { from, to, days: sharedDays } : null,
    match: { sameType: a.type === b.type, exactScore: two(exact), areaLevel: 'District', roughAreaMatch: false, shares: { [a.id]: share(a), [b.id]: share(b) }, notes: [],
      calculation: `Place 40 x ${shared.length}/${smaller} = ${two(parts.place)}. ${sharedDays ? `Dates 30 x ${sharedDays}/${all} = ${two(parts.dates)}` : `${gapDays} days apart = ${two(parts.dates)}`}. Type ${parts.type}. In all ${Math.round(exact)}.`,
      placePoints: two(parts.place), datesPoints: two(parts.dates), typePoints: parts.type, sharedAreas: shared.length, areasTogether: together, areasOfSmaller: smaller, sharedDays, daysTogether: all, gapDays, suggestion: ['', a.type === b.type ? 'They are of the same type, so you may like to ask the other team whether you can run them together.' : 'They are of different types, so check whether the same health workers are needed.'] },
  };
}

export function createCalendar(today) {
  const at = (day, hour = 0) => Date.parse(`${day}T00:00:00Z`) - HOUR + hour * HOUR; // Lagos is one hour ahead of UTC all year
  const ago = (n, hour = 10) => at(addDays(today, -n), hour);
  const campaigns = [];
  const flags = [];
  const audit = [];
  const events = [];
  const log = (time, country, name) => { if (time <= Date.now()) events.push({ time, country, name }); };
  function add([name, type, organisation, source, from, to, districts, added]) {
    const n = campaigns.length + 1;
    const c = { id: uuid(n), n, name, type, organisation, source, start: addDays(today, from), end: addDays(today, to), areas: districts.map((d) => areaOf(d).key), country: areaOf(districts[0]).country.toLowerCase(), added: ago(added), modified: ago(added), status: 'PLANNED' };
    campaigns.push(c);
    audit.push({ entityId: c.id, action: 'CREATED', actorKind: organisation ? 'PARTNER' : 'HCM', time: c.added, changes: {} });
    log(c.added, c.country, 'CAMPAIGN_ADDED');
    return c;
  }
  function change(c, time, changes, status) {
    c.modified = Math.max(c.modified, time);
    audit.push({ entityId: c.id, action: status ? 'STATUS_CHANGED' : 'UPDATED', actorKind: c.organisation ? 'PARTNER' : 'HCM', time, changes });
    log(time, c.country, 'CAMPAIGN_UPDATED');
  }
  function flag(a, b, found, more = {}) {
    const k = { id: uuid(900 + flags.length), a, b, ...judge(a, b), status: 'OPEN', created: found, history: [{ action: 'FOUND', time: found, toStatus: 'OPEN' }], ...more };
    k.match.moreRoomToChange = b.organisation && !MORE[b.name]?.final ? b.id : a.organisation && !MORE[a.name]?.final ? a.id : null;
    flags.push(k);
    log(found, a.country, 'CLASH_FLAGGED');
    return k;
  }
  const step = (k, time, action, toStatus) => {
    const side = action.includes('COMBINE') && action !== 'PROPOSE_COMBINE' ? k.b : k.a;
    k.history.push({ action, time, fromStatus: k.status, toStatus, ...(/COMBINE|MARK/.test(action) ? { actingCampaignId: side.id } : {}) });
    if (action === 'PROPOSE_COMBINE') k.offeredBy = k.a.id;
    k.status = toStatus;
    if (['RESOLVED', 'ENDED'].includes(toStatus)) k.resolved = time;
    log(time, k.a.country, ['AUTO_RESOLVED', 'ENDED'].includes(action) ? 'CLASH_CLOSED' : 'CLASH_ACTED_ON');
  };

  for (const [found, begins, length, how, when, one, two, type, districts] of PAST) {
    const a = add([...[one[0], type, one[1], one[2]], begins - 2, begins + length - 1, districts, found + 3]);
    const b = add([...[two[0], type, two[1], two[2]], begins, begins + length + 1, districts, found]);
    const k = flag(a, b, ago(found) + 60000);
    if (how === 'together' || begins === 50) step(k, ago(when + 2, 9), 'PROPOSE_COMBINE', 'COMBINE_PROPOSED');
    if (how === 'together') step(k, ago(when), 'ACCEPT_COMBINE', 'COMBINED');
    if (begins === 50) step(k, ago(when + 1, 11), 'DECLINE_COMBINE', 'OPEN');
    if (how === 'moved') {
      step(k, ago(when, 9), 'MARK_CLASH', 'CONFIRMED_CLASH');
      const was = b.start;
      const last = b.end;
      b.start = addDays(b.start, 32); b.end = addDays(b.end, 32);
      change(b, ago(when, 12), { startDate: { from: at(was), to: at(b.start) }, endDate: { from: at(last, 24) - 1, to: at(b.end, 24) - 1 } });
    }
    if (how === 'places') { b.areas = [areaOf('Toro').key]; change(b, ago(when, 12), { areas: { added: b.areas, removed: [areaOf('Dass').key] } }); }
    if (how === 'cancelled') { b.status = 'CANCELLED'; change(b, ago(when, 12), { status: { from: 'PLANNED', to: 'CANCELLED' } }, true); }
    if (['moved', 'places', 'cancelled'].includes(how)) step(k, ago(when, 12), 'AUTO_RESOLVED', 'RESOLVED');
    else if (a.end < today) step(k, at(addDays(a.end, 1), 2), 'ENDED', 'ENDED');
  }
  const now = LIST.map(add);
  now.forEach((a, i) => now.slice(i + 1).forEach((b) => { if (!(MORE[a.name]?.series && MORE[a.name].series === MORE[b.name]?.series) && judge(a, b)) flag(a, b, Math.max(a.added, b.added) + 60000); }));
  const between = (x, y) => flags.find((k) => k.a.name === x && k.b.name === y);
  step(between('Polio round, Gaza province', 'Polio drops in the camps'), ago(5), 'PROPOSE_COMBINE', 'COMBINE_PROPOSED');
  step(between('Measles catch-up round', 'Measles follow-up'), ago(2), 'MARK_CLASH', 'CONFIRMED_CLASH');
  [['Bednets for new mothers', 8], ['School deworming days', 15], ['Polio round 1', 2], ['Polio round, Gaza province', 1], ['Cholera vaccine, coast', 1]].forEach(([name, when]) => change(campaigns.find((c) => c.name === name), ago(when, 15), { planUrl: { from: null, to: 'plan' } }));

  // Use of the calendar: more every week, few at weekends. The same numbers at every start.
  let seed = 7;
  const chance = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const website = [];
  const count = (day, name, n, part = '', value = '') => { if (n > 0) website.push({ day, name, part, value, n }); };
  for (let back = 70; back >= 0; back -= 1) {
    const day = addDays(today, -back);
    const quiet = [1, 1.15, 1.05, 0.95, 0.8, 0.3, 0.15][(Math.round(Date.parse(`${day}T00:00:00Z`) / 86400000) + 3) % 7];
    const many = Math.round((10 + (70 - back) * 0.7) * quiet * (0.8 + chance() * 0.4));
    count(day, 'page_view', many);
    const opened = Math.round(many * 0.45);
    count(day, 'campaign_viewed', opened);
    now.slice(0, 9).forEach((c, i) => count(day, 'campaign_viewed', Math.round((opened * (9 - i)) / 45), 'campaign', c.id));
    const filtered = Math.round(many * 0.3);
    count(day, 'filter_applied', filtered);
    [['POLIO', 0.4], ['BEDNET', 0.25], ['dhis2', 0.2], ['MEASLES_RUBELLA', 0.15]].forEach(([v, part]) => count(day, 'filter_applied', Math.round(filtered * part), 'filter', v));
    [['timeline', 0.6], ['month', 0.3], ['list', 0.1]].forEach(([v, part]) => count(day, 'calendar_view_changed', Math.round(many * 0.2 * part), 'view', v));
    [['nigeria', 0.7], ['mozambique', 0.3]].forEach(([v, part]) => count(day, 'country_selected', Math.round(many * 0.25 * part), 'country', v));
    count(day, 'calendar_file_downloaded', Math.round(many * 0.06)); count(day, 'calendar_link_opened', Math.round(many * 0.04)); count(day, 'subscription_created', Math.round(many * 0.02));
    for (const [name, often] of [['CALENDAR_FILE_DOWNLOADED', 0.06], ['CALENDAR_FEED_FETCHED', 0.2], ['PARTNER_SIGNED_IN', 0.08], ['EMAIL_SENT', 0.12], ['SUBSCRIBED', 0.02], ['UNSUBSCRIBED', 0.003]]) {
      for (let i = 0; i < many; i += 1) if (chance() < often) log(at(day, 8 + Math.floor(chance() * 9)), chance() < 0.7 ? 'nigeria' : 'mozambique', name);
    }
  }

  const questions = [];
  const ask = (times, topic, outcome, place, words, useful = null) => { for (let i = 0; i < times; i += 1) { const time = ago(Math.floor((i * 41) / times), 9 + (i % 8)); if (time <= Date.now()) questions.push({ at: new Date(time).toISOString(), topic, outcome, place, words, useful, cost: null }); } };
  ask(46, 'campaigns', 'answered', 'Kanam, Plateau, Nigeria', 'What is running in Kanam?', 1);
  ask(38, 'clashes', 'answered', 'Jos North, Plateau, Nigeria', 'Any overlaps in Jos North?', 1);
  ask(27, 'dates', 'answered', 'Chibuto, Gaza, Mozambique', 'When is Chibuto free for 5 days?', 1);
  ask(9, 'changes', 'answered', null, 'What changed this week?', 1);
  ask(14, 'campaigns', 'none_found', 'Bokkos', 'Any campaign in Bokkos?');
  ask(9, 'campaigns', 'none_found', 'Limpopo', 'What is planned in Limpopo?');
  ask(7, 'help', 'missed', null, 'How many children will the campaign reach?');
  ask(4, 'help', 'missed', null, 'Who is the contact person for this campaign?');

  const show = (c) => ({
    id: c.id, sourceSystem: c.source, externalId: `SAMPLE-${c.n}`, campaignName: c.name, projectType: c.type, campaignType: c.type, organisationName: c.organisation, hierarchyType: 'ADMIN', country: c.country, sourceKind: c.source === 'HCM' ? 'HCM' : c.source === 'PAPER' ? 'PAPER' : 'OTHER_PLATFORM',
    status: c.status, stage: c.end < today ? 'COMPLETED' : c.start <= today ? 'ONGOING' : c.organisation && !MORE[c.name]?.final ? 'PLANNED' : 'CONFIRMED', tags: MORE[c.name]?.tags ?? [], planUrl: MORE[c.name]?.plan, seriesId: MORE[c.name]?.series, selfReported: ['PAPER', 'CSV'].includes(c.source), activities: (MORE[c.name]?.steps ?? []).map(([from, to, what]) => ({ startDate: at(addDays(today, from)), endDate: at(addDays(today, to), 24) - 1, what })), startDate: at(c.start), endDate: at(c.end, 24) - 1, createdTime: c.added, lastModifiedTime: c.modified,
  });
  const stage = (c) => show(c).stage;
  const showFlag = (k) => ({
    id: k.id, country: k.a.country, type: 'OVERLAP', status: k.status, matchScore: k.matchScore, strength: k.strength, reason: k.reason, gapDays: k.gapDays, campaigns: [show(k.a), show(k.b)], createdTime: k.created, resolvedTime: k.resolved ?? null, history: k.history, allowedDecisions: CAN[k.status] ?? [], proposedByCampaignId: k.offeredBy,
    overlap: k.overlap && { startDate: at(k.overlap.from), endDate: at(k.overlap.to, 24) - 1, days: k.overlap.days }, match: { ...k.match, stages: { [k.a.id]: stage(k.a), [k.b.id]: stage(k.b) }, whereToChange: Object.fromEntries([k.a, k.b].map((c) => [c.id, c.source === 'HCM' ? 'HCM' : c.source === 'PAPER' ? 'the calendar' : 'its own platform'])) },
  });
  const page = (list, name, { limit = 50, offset = 0 } = {}) => ({ [name]: list.slice(offset, offset + limit), totalCount: list.length });

  // The answer to one call, or null when there is no such address.
  function answer(address, body = {}) {
    const url = new URL(address, 'http://calendar.sample');
    const path = decodeURIComponent(url.pathname);
    const said = body.SearchCriteria ?? {};
    if (path === '/v1/campaign/_search') return page(campaigns.map(show), 'Campaigns', said);
    if (path === '/v1/clash/_search') return page(flags.map(showFlag), 'Clashes', said);
    if (path === '/v1/audit/_search') return page(audit.filter((e) => e.time >= said.fromDate && e.time <= said.toDate).sort((a, b) => b.time - a.time), 'AuditEntries', said);
    if (path === '/v1/settings/_search') return { Settings: { country: body.country, checkBoundaryType: 'District', windowDays: 14, flagFromPct: 60, strongFromPct: 80, busyAreaCampaigns: 5, placeWeight: 40, datesWeight: 30, typeWeight: 30, appliesFrom: 'DEFAULT' } };
    if (path === '/v1/telemetry/_summary') {
      const own = events.filter((e) => e.country === body.country && e.time >= body.fromDate && e.time <= body.toDate);
      const n = Object.fromEntries([...Map.groupBy(own, (e) => e.name)].map(([name, list]) => [name, list.length]));
      return { events: n, campaignsAdded: n.CAMPAIGN_ADDED ?? 0, campaignsUpdated: n.CAMPAIGN_UPDATED ?? 0, calendarFileDownloads: n.CALENDAR_FILE_DOWNLOADED ?? 0, calendarFeedFetches: n.CALENDAR_FEED_FETCHED ?? 0, subscriptionsConfirmed: n.SUBSCRIBED ?? 0, unsubscribes: n.UNSUBSCRIBED ?? 0, emailsSent: n.EMAIL_SENT ?? 0 };
    }
    if (path === '/v1/areas') {
      const parent = url.searchParams.get('parent') ?? '';
      const level = parent ? parent.split('/').length : 0;
      const under = AREAS.filter((a) => !parent || a.key.startsWith(`${parent}/`)).map((a) => ({ key: a.key.split('/').slice(0, level + 1).join('/'), name: [a.country, a.region, a.name][level], levelName: ['Country', 'Province', 'District'][level] }));
      return { Areas: [...new Map(under.map((a) => [a.key, a])).values()] };
    }
    if (path === '/v1/clash/_check') {
      const plan = body.CampaignDetails;
      const planned = { type: plan.projectType, start: dayPicked(plan.startDate, ZONE), end: dayPicked(plan.endDate, ZONE), areas: plan.areas.map((a) => a.path.join('/')) };
      const found = campaigns.filter((c) => c.status === 'PLANNED' && c.end >= today).map((c) => ({ ...judge(planned, c), c })).filter((r) => r.matchScore);
      // As the calendar does: a place where five campaigns or more run in a month of the plan, this one counted too.
      const busy = [];
      for (let m = planned.start.slice(0, 7); m <= planned.end.slice(0, 7); m = addDays(`${m}-01`, 32).slice(0, 7)) for (const key of planned.areas) {
        const names = campaigns.filter((c) => c.status === 'PLANNED' && c.areas.includes(key) && c.start.slice(0, 7) <= m && c.end.slice(0, 7) >= m).map((c) => c.name);
        if (names.length >= 4) busy.push({ area: key, areaName: AREAS.find((a) => a.key === key)?.name, month: m, campaigns: names.length + 1, campaignNames: [plan.campaignName, ...names] });
      }
      return { windowDays: 14, flagFromPct: 60, busyAreaNotices: busy, results: found.map(({ c, ...r }) => ({ ...r, otherCampaign: show(c) })) };
    }
    const [, id, history] = path.match(/^\/v1\/campaign\/([^/]+)(\/history)?$/) ?? [];
    const c = campaigns.find((x) => x.id === id);
    if (!c) return null;
    if (!history) return { ...show(c), areas: c.areas };
    const own = flags.filter((k) => [k.a, k.b].includes(c)).flatMap((k) => k.history.map((h) => ({ ...h, kind: 'FLAG', otherCampaignId: (k.a === c ? k.b : k.a).id })));
    return { History: [...audit.filter((e) => e.entityId === id).map((e) => ({ ...e, kind: 'CAMPAIGN' })), ...own].sort((a, b) => b.time - a.time) };
  }
  return { answer, website, questions };
}
