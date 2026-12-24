// Every number of the usage page, worked out in one place, so that the page only draws and the question box reads the same numbers.
// A part that cannot be read is null and named in "missing". Null means not known. It is never shown as 0.
import { sourceName, typeName } from '../assistant/tools.js';
import { findClashes } from '../clash.js';
import { addDays, dayPicked, daysBetween, overlap } from '../dates.js';

export const PERIODS = [7, 30, 90];
// A campaign that starts this soon and was not touched for this long is worth a look.
const SOON_DAYS = 45;
const UNTOUCHED_DAYS = 30;
// When an open overlap has to be looked at: now when it begins within 14 days, or within 30 days and is strong. Soon within 60 days.
const NOW_DAYS = 14;
const NOW_STRONG_DAYS = 30;
const SOON_TO_DECIDE_DAYS = 60;
const KEEP_MS = 15000;
const MOST_KEPT = 60;
const MOST_ROWS = 2000;
const DECIDED = ['MARK_CLASH', 'ACCEPT_COMBINE'];
const GONE = ['AUTO_RESOLVED', 'ENDED'];
// The website asks why a campaign is changed or deleted. This is its answer for delivering it with another one, in the website's four languages.
const TOGETHER = ['Delivering it together with another campaign', 'Mise en œuvre conjointe avec une autre campagne', 'Vamos realizá-la em conjunto com outra campanha', 'Kuitekeleza pamoja na kampeni nyingine'];
// What can be chosen on the page. stage says how settled a campaign is. strength and state belong to an overlap, the others to a campaign. q looks through names.
export const FILTERS = ['country', 'region', 'type', 'source', 'organisation', 'stage', 'strength', 'state', 'q'];
const OF_CAMPAIGN = ['country', 'region', 'type', 'source', 'organisation', 'stage', 'q'];
export const NO_COUNTRY = 'none';
// A flag closes in the same moment as the change that ended it.
const SAME_MOMENT_MS = 600000;
const STEPS = { FOUND: 'found', REOPENED: 'came back', TYPE_CHANGED: 'changed', STRENGTH_ROSE: 'became stronger', AUTO_RESOLVED: 'closed by the calendar', ENDED: 'a campaign ended', PROPOSE_COMBINE: 'one team offered to run together', ACCEPT_COMBINE: 'both run together', DECLINE_COMBINE: 'one team said no to running together', MARK_CLASH: 'dates must move' };
const CAN = { mark_clash: 'say that dates must move', propose_combine: 'offer to run together', accept_combine: 'accept to run together', decline_combine: 'say no to running together' };
const FIELDS = { startDate: 'dates', endDate: 'dates', areas: 'places', boundaryCodes: 'places', boundaries: 'places', stage: 'how settled it is', ownerStage: 'how settled it is', status: 'status', name: 'name', campaignName: 'name', planUrl: 'plan link', tags: 'tags', activities: 'steps', projectType: 'type', campaignType: 'type', organisationName: 'organisation', ownerEmail: 'contact' };
const HAPPENED = {
  CAMPAIGN_ADDED: 'Campaigns added', CAMPAIGN_UPDATED: 'Campaigns changed', CLASH_FLAGGED: 'Overlaps found', CLASH_CLOSED: 'Overlaps closed by the calendar', CLASH_ACTED_ON: 'Decisions on overlaps', CALENDAR_FILE_DOWNLOADED: 'Calendar files downloaded',
  CALENDAR_FEED_FETCHED: 'Calendar links read by calendar apps', SUBSCRIBED: 'Email sign-ups', UNSUBSCRIBED: 'Email sign-offs', OWNER_EMAILS_STOPPED: 'Owners who stopped emails', EMAIL_SENT: 'Emails sent', PARTNER_SIGNED_IN: 'Partner sign-ins', SETTINGS_CHANGED: 'Rules changed',
};
const loose = (v) => String(v ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const title = (key) => key.replace(/\b\p{L}/gu, (l) => l.toUpperCase());
const choices = (items) => [...Map.groupBy(items.filter((x) => x.value), (x) => x.value)].map(([value, v]) => ({ value, name: v[0].name ?? value, count: v.length })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
const TOPICS = { clashes: 'overlaps', my_calendar: 'my own calendar' };

const top = (items, most = 8) => [...Map.groupBy(items.filter((x) => x !== null && x !== undefined && x !== ''), (x) => x)].map(([name, v]) => ({ name, count: v.length })).sort((a, b) => b.count - a.count || String(a.name).localeCompare(String(b.name))).slice(0, most);
const spread = (list, steps) => { const known = list.filter((n) => n !== null); let above = -Infinity; return steps.map(([to, name]) => { const count = known.filter((n) => n > above && n <= to).length; above = to; return { name, count }; }); };
const middle = (list) => { const s = [...list].sort((a, b) => a - b); return s.length ? Math.round((s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2) : null; };
const placeOf = (a) => [a.district, a.region].filter(Boolean).join(', ');

// Without the calendar's own list, the overlaps come from what was noticed here at each reading.
function fromLog(events) {
  const flags = new Map();
  for (const e of events) {
    if (e.kind === 'clash_found') flags.set(e.clash, { id: e.clash, pair: e.clash, sides: [e.data.a.id, e.data.b.id], names: [e.data.a.name, e.data.b.name], state: 'open', score: null, strength: null, reason: null, foundAt: Date.parse(e.at), begins: e.data.first, place: placeOf({ district: e.data.districts[0]?.name, region: e.data.districts[0]?.region }), steps: [{ at: Date.parse(e.at), what: 'FOUND' }], because: null, sharedAreas: e.data.districts.length, districtDays: e.data.districtDays });
    const f = flags.get(e.clash);
    if (!f) continue;
    if (e.kind === 'clash_changed') f.begins = e.data.first;
    if (e.kind === 'clash_settled') { const together = e.data.how === 'together'; f.state = together ? 'agreed' : 'closed'; f.because = { moved: 'dates moved', removed: 'cancelled' }[e.data.how] ?? null; f.steps.push({ at: Date.parse(e.at), what: together ? 'ACCEPT_COMBINE' : 'AUTO_RESOLVED' }); }
    if (e.kind === 'clash_ended') { f.state = 'closed'; f.steps.push({ at: Date.parse(e.at), what: 'ENDED' }); }
  }
  return [...flags.values()];
}

export function createOverview({ config, today, campaigns, flags: readFlags, service = null, meta = () => new Map(), log, website, questions: readQuestions, reading, withoutDistrict = () => 0, say = () => {} }) {
  const zone = config.timeZone;
  const dayOf = (ms) => (ms ? dayPicked(ms, zone) : null);
  const kept = new Map();

  // The calendar counts per country, so each country is asked for. "default" holds what has no country.
  async function counts(scopes, from, to) {
    return Promise.all(scopes.map(async (key) => {
      const n = await service.summary(key, from, to);
      // A small count is left out and named in "suppressed": it is not known, which is not the same as 0.
      const of = (name, value) => value ?? (n.suppressed?.includes(name) ? null : 0);
      return { key: key === 'default' ? NO_COUNTRY : key, calendarFiles: of('calendarFileDownloads', n.calendarFileDownloads), calendarFeed: of('calendarFeedFetches', n.calendarFeedFetches), subscribed: of('subscriptionsConfirmed', n.subscriptionsConfirmed), unsubscribed: of('unsubscribes', n.unsubscribes), emailsSent: of('emailsSent', n.emailsSent), campaignsAdded: of('campaignsAdded', n.campaignsAdded), campaignsUpdated: of('campaignsUpdated', n.campaignsUpdated), signedIn: of('events.PARTNER_SIGNED_IN', n.events?.PARTNER_SIGNED_IN), events: n.events ?? {}, smallBelow: n.suppressed?.length ? n.smallCountsBelow ?? null : null };
    }));
  }
  // What the calendar is asked for, once for a period, whatever is chosen on the page.
  const asked = new Map();
  function ask(days, from, earlier) {
    const old = asked.get(days);
    if (old && old.from === from && Date.now() - old.at < KEEP_MS) return old.work;
    const work = (async () => {
      const missing = [];
      const attempt = async (name, job) => { try { return await job(); } catch (error) { missing.push(name); say(`usage page: ${name} not read: ${error.message}`); return null; } };
      const scopes = await attempt('reach', async () => ['default', ...await service.countries()]);
      const [reachNow, reachBefore, audit, rules] = await Promise.all([
        scopes && attempt('reach', () => counts(scopes, startOf(from), Date.now())),
        scopes && attempt('reach', () => counts(scopes, startOf(earlier.from), startOf(from) - 1)),
        attempt('changes', () => service.audit(startOf(earlier.from), Date.now())),
        scopes && attempt('rules', () => Promise.all(scopes.map(async (key) => [key === 'default' ? NO_COUNTRY : key, await service.settings(key)]))),
      ]);
      return { missing, reachNow, reachBefore, audit, rules: new Map(rules ?? []) };
    })();
    asked.set(days, { at: Date.now(), from, work });
    return work;
  }
  // The start of a day in the calendar's own time zone, found by asking which day a moment falls on.
  function startOf(day) {
    let t = Date.parse(`${day}T00:00:00Z`) - 14 * 3600000;
    while (new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(t) < day) t += 1800000;
    return t;
  }

  async function build(days, chosen) {
    const now = today();
    const from = addDays(now, 1 - days);
    const earlier = { from: addDays(from, -days), to: addDays(from, -1) };
    const isNow = (day) => day !== null && day >= from && day <= now;
    const isBefore = (day) => day !== null && day >= earlier.from && day <= earlier.to;
    const pair = (a, b) => ({ now: a, before: b });
    const both = (list, dayOfOne) => pair(list.filter((x) => isNow(dayOfOne(x))).length, list.filter((x) => isBefore(dayOfOne(x))).length);
    const everyone = campaigns();
    const byId = new Map(everyone.map((c) => [c.id, c]));
    const byRef = new Map(everyone.filter((c) => c.ref).map((c) => [c.ref, c]));
    const about = meta();
    const events = log.list();
    const allFlags = service ? readFlags() : fromLog(events);
    const { missing: notRead, reachNow, reachBefore, audit, rules } = service ? await ask(days, from, earlier) : { missing: ['reach'], reachNow: null, reachBefore: null, audit: null, rules: new Map() };
    const missing = [...notRead, ...(allFlags ? [] : ['overlaps'])];

    // A country has a key in the calendar and a name people know.
    const countryKey = (c) => (about.get(c.ref)?.country ?? loose(c.country ?? c.areas.find((a) => a.country)?.country)) || NO_COUNTRY;
    const countryNames = new Map([[NO_COUNTRY, 'Country not given'], ...everyone.map((c) => [countryKey(c), c.areas.find((a) => a.country)?.country ?? c.country]).filter(([k, n]) => k !== NO_COUNTRY && n)]);
    const countryName = (key) => countryNames.get(key) ?? title(key);

    const regionOf = (a) => a.region ?? null;
    // Ahead: planned (dates can still change), confirmed, or not said. Otherwise by today's date.
    const stageOf = (c) => (c.end < now ? 'completed' : c.start <= now ? 'ongoing' : ['planned', 'confirmed'].includes(about.get(c.ref)?.stage) ? about.get(c.ref).stage : 'not said');
    // What is chosen on the page. An overlap belongs to a choice when one of its two campaigns does.
    const words = loose(chosen.q).split(/\s+/).filter(Boolean);
    const says = new Map(words.length ? everyone.map((c) => [c.id, loose([c.name, c.organisation, typeName(c.type), sourceName(c.source), countryName(countryKey(c)), ...(about.get(c.ref)?.tags ?? []), ...(about.get(c.ref)?.steps ?? []).map((x) => x.what), ...c.areas.flatMap((a) => [a.district, a.region])].join(' '))]) : []);
    const fits = (c) => Boolean(c) && (!chosen.country || countryKey(c) === chosen.country) && (!chosen.region || c.areas.some((a) => regionOf(a) === chosen.region)) && (!chosen.stage || stageOf(c) === chosen.stage) && (!chosen.type || typeName(c.type) === chosen.type) && (!chosen.source || sourceName(c.source) === chosen.source) && (!chosen.organisation || c.organisation === chosen.organisation) && words.every((w) => says.get(c.id).includes(w));
    const ofCampaign = OF_CAMPAIGN.some((k) => chosen[k]);
    const ofOverlap = Boolean(chosen.strength || chosen.state);
    const narrowed = ofCampaign || ofOverlap;
    const flags = allFlags?.filter((f) => (!chosen.strength || f.strength === chosen.strength) && (!chosen.state || f.state === chosen.state) && (!ofCampaign || f.sides.some((id) => fits(byId.get(id))))) ?? null;
    const inThese = ofOverlap && new Set((flags ?? []).flatMap((f) => f.sides));
    const list = everyone.filter((c) => fits(c) && (!inThese || inThese.has(c.id)));
    const listed = new Set(list.map((c) => c.id));

    // What was changed, and by which kind of person
    const changes = (service ? audit?.entries.map((e) => ({ day: dayOf(e.time), at: e.time, what: e.action, by: e.actorKind?.toLowerCase() ?? null, c: byRef.get(e.entityId) ?? null, dates: e.changes?.startDate || e.changes?.endDate, areas: Object.keys(e.changes ?? {}).some((k) => /area|boundar/i.test(k)), status: e.changes?.status?.to ?? null, together: TOGETHER.some((x) => String(e.changes?.reason ?? '').startsWith(x)), fields: e.action === 'CREATED' ? [] : Object.keys(e.changes ?? {}).filter((k) => k !== 'reason') })) ?? null
      : events.filter((e) => ['campaign_added', 'campaign_changed', 'campaign_removed'].includes(e.kind)).map((e) => ({ day: e.day, at: Date.parse(e.at), what: { campaign_added: 'CREATED', campaign_changed: 'UPDATED', campaign_removed: 'REMOVED' }[e.kind], by: 'system', c: byId.get(e.campaign) ?? { name: e.data?.name ?? null, organisation: e.organisation }, dates: null, areas: false, status: null, fields: [] })))?.filter((x) => !narrowed || listed.has(x.c?.id)) ?? null;

    // Overlaps
    const shape = (f) => {
      const [a, b] = f.sides.map((id) => byId.get(id));
      const there = a && b ? new Set(b.areas.map((x) => x.placeKey)) : new Set();
      const places = a?.areas.filter((x) => there.has(x.placeKey)) ?? [];
      const shared = a && b ? overlap(a.start, a.end, b.start, b.end) : null;
      const closed = f.state === 'closed';
      // Once closed, the dates may have moved, so what counts is the day it would have begun when it was flagged.
      const begins = (closed ? f.begins ?? dayOf(f.beginsAt) : null) ?? shared?.start ?? (a && b ? [a.start, b.start].sort()[1] : f.begins ?? dayOf(f.beginsAt));
      const last = f.steps.findLast((s) => GONE.includes(s.what));
      const cause = !closed || !last ? null : last.what === 'ENDED' ? 'campaign ended' : f.because ?? (() => {
        const x = (changes ?? []).filter((y) => y.c && f.sides.includes(y.c.id) && Math.abs(y.at - last.at) <= SAME_MOMENT_MS);
        return x.some((y) => y.status === 'CANCELLED') ? 'cancelled' : x.some((y) => y.dates) ? 'dates moved' : x.some((y) => y.areas) ? 'places changed' : null;
      })();
      // Both teams agreed and nobody took it back: settled, also after one of the campaigns has ended.
      const said = f.steps.findLast((s) => ['ACCEPT_COMBINE', 'DECLINE_COMBINE', 'MARK_CLASH', 'REOPENED'].includes(s.what));
      const agreed = said?.what === 'ACCEPT_COMBINE' ? said.at : f.state === 'agreed' ? f.steps.at(-1)?.at : null;
      const settled = agreed || ['dates moved', 'places changed'].includes(cause);
      return { f, a, b, places, shared, begins, cause, over: dayOf(agreed ?? last?.at), settled: Boolean(settled), how: agreed ? 'run together' : cause, found: dayOf(f.foundAt), decidedAt: f.steps.find((s) => DECIDED.includes(s.what))?.at ?? null };
    };
    const known = (flags ?? []).map(shape);
    const waiting = known.filter((k) => ['open', 'proposed'].includes(k.f.state) && k.a && k.b);
    const side = (c) => ({ name: c.name, type: typeName(c.type), organisation: c.organisation, source: sourceName(c.source), start: c.start, end: c.end });
    const detail = (k) => ({ country: countryName(k.a ? countryKey(k.a) : NO_COUNTRY), parts: k.f.parts ?? null, sharedAreas: k.f.sharedAreas ?? (k.places.length || null), areasTogether: k.f.areasTogether ?? null, stages: k.f.stages ?? [null, null], changedIn: k.f.changedIn ?? [null, null],
      // How much of each campaign is touched, in percent, and what else the calendar says about the pair.
      shares: k.f.shares ?? [null, null], exactScore: k.f.exact ?? null, workedOut: k.f.workedOut ?? null, daysTogether: k.f.daysTogether ?? null, sameType: k.f.sameType ?? (k.a && k.b ? typeName(k.a.type) === typeName(k.b.type) : null), comparedBy: k.f.areaLevel ?? null, roughPlaces: k.f.roughPlaces ?? false, advice: (k.f.advice ?? []).slice(1), notes: k.f.notes ?? [],
      canDecide: (k.f.canDecide ?? []).map((d) => CAN[d] ?? d.replaceAll('_', ' ')), offeredBy: k.f.offeredBy >= 0 && k.f.offeredBy !== null ? k.f.names[k.f.offeredBy] ?? null : null,
    });
    const rows = waiting.map((k) => ({
      id: k.f.pair, a: side(k.a), b: side(k.b), ...detail(k), place: k.places.length ? placeOf(k.places[0]) : null, morePlaces: Math.max(0, k.places.length - 1), score: k.f.score, strength: k.f.strength, state: k.f.state,
      start: k.shared?.start ?? null, end: k.shared?.end ?? null, sharedDays: k.shared?.days ?? 0, gapDays: k.shared ? 0 : Math.max(1, daysBetween(k.a.end < k.b.start ? k.a.end : k.b.end, k.begins)),
      beginsInDays: daysBetween(now, k.begins), waitingDays: k.found ? Math.max(0, daysBetween(k.found, now)) : null, easierToMove: byId.get(k.f.easierToMove)?.name ?? null,
      reason: k.f.score === null ? null : k.shared ? `Same place, ${k.shared.days} ${k.shared.days === 1 ? 'day' : 'days'} in common.` : 'Same place, no day in common, close together.',
    })).map((x) => ({
      ...x,
      when: x.beginsInDays <= NOW_DAYS || (x.beginsInDays <= NOW_STRONG_DAYS && x.strength === 'strong') ? 'now' : x.beginsInDays <= SOON_TO_DECIDE_DAYS ? 'soon' : 'later',
      // Districts times shared days: how much work is planned twice when nobody acts.
      districtDays: (x.sharedAreas ?? 0) * x.sharedDays,
      // The campaigns whose dates are not final yet, and where each is changed.
      canStillMove: [x.a, x.b].map((c, i) => (x.stages[i] === 'planned' && c.start > now ? { name: c.name, organisation: c.organisation, changedIn: x.changedIn[i] } : null)).filter(Boolean),
    })).sort((x, y) => x.beginsInDays - y.beginsInDays || (y.score ?? 0) - (x.score ?? 0));
    // Which two teams have to talk, and about how many overlaps. A campaign without an organisation goes by where it comes from.
    const teamOf = (c) => c.organisation ?? (c.source === 'HCM' ? 'HCM campaigns' : `${c.source}, no organisation given`);
    const teams = [...Map.groupBy(rows, (x) => [teamOf(x.a), teamOf(x.b)].sort().join(' | ')).values()].map((own) => ({ a: [teamOf(own[0].a), teamOf(own[0].b)].sort()[0], b: [teamOf(own[0].a), teamOf(own[0].b)].sort()[1], open: own.length, strong: own.filter((x) => x.strength === 'strong').length, firstInDays: own[0].beginsInDays, longestWaitDays: Math.max(...own.map((x) => x.waitingDays ?? 0)), places: [...new Set(own.map((x) => x.place).filter(Boolean))].slice(0, 4) })).sort((x, y) => x.firstInDays - y.firstInDays || y.open - x.open);
    const typePairs = top(rows.map((x) => [x.a.type, x.b.type].sort().join(' + ')));
    const step = (what) => (k) => dayOf(k.f.steps.find((s) => what.includes(s.what))?.at);
    const due = known.filter((k) => k.begins && isNow(k.begins));
    const overlaps = flags && {
      found: both(known, (k) => k.found), decided: both(known, step(DECIDED)), agreed: both(known, step(['ACCEPT_COMBINE'])), closedByItself: both(known.filter((k) => k.f.state === 'closed'), step(GONE)),
      decidedBeforeStart: { decided: due.filter((k) => k.decidedAt && dayOf(k.decidedAt) < k.begins).length, of: due.filter((k) => k.f.state !== 'closed' || k.decidedAt || !(step(GONE)(k) < k.begins)).length },
      medianDaysToDecide: middle(known.filter((k) => k.decidedAt && isNow(dayOf(k.decidedAt))).map((k) => Math.max(0, daysBetween(k.found, dayOf(k.decidedAt))))),
      // How early the calendar saw them: days between finding one and its first day.
      foundDaysAhead: middle(known.filter((k) => k.begins && isNow(k.found) && k.found < k.begins).map((k) => daysBetween(k.found, k.begins))),
      // How long the open ones have waited, and how soon they begin. Each open one is counted once in each.
      waitingFor: spread(waiting.map((k) => (k.found ? daysBetween(k.found, now) : null)), [[7, 'up to 7 days'], [30, '8 to 30 days'], [Infinity, 'more than 30 days']]),
      beginsIn: spread(waiting.map((k) => daysBetween(now, k.begins)), [[-1, 'already begun'], [14, 'within 14 days'], [60, '15 to 60 days'], [Infinity, 'later']]),
      byKind: { sameType: waiting.filter((k) => detail(k).sameType).length, otherType: waiting.filter((k) => detail(k).sameType === false).length, sharedDays: waiting.filter((k) => k.shared).length, onlyClose: waiting.filter((k) => !k.shared).length },
      byType: top(waiting.flatMap((k) => [...new Set([typeName(k.a.type), typeName(k.b.type)])])),
      // Open ones where at least one side can still change its dates easily, and where that is done.
      canStillMove: rows.filter((x) => x.canStillMove.length).length, changedIn: top(waiting.flatMap((k) => [...new Set((k.f.changedIn ?? []).filter(Boolean))])),
      byStrength: top(waiting.map((k) => k.f.strength)), byPlace: top(waiting.flatMap((k) => k.places.map(placeOf))),
    };

    // Who keeps the calendar up to date
    // Only the newest 2,000 changes are read. When there were more, the time before is not whole, so it is not shown.
    const whole = !service || (audit && audit.entries.length >= (audit.total ?? 0));
    const changed = (test) => (changes ? pair(changes.filter((x) => isNow(x.day) && test(x)).length, whole ? changes.filter((x) => isBefore(x.day) && test(x)).length : null) : null);
    const orgsIn = (test) => new Set(changes.filter((x) => test(x.day) && x.c?.organisation).map((x) => x.c.organisation.toLowerCase())).size;
    const moved = (x) => Boolean(x.dates) && x.what !== 'CREATED';
    const add = (counted, pick) => (counted ? counted.filter((x) => !chosen.country || x.key === chosen.country).reduce((n, x) => n + (pick(x) ?? 0), 0) : null);
    const from2 = (key) => (reachNow || reachBefore ? pair(add(reachNow, (x) => x[key]), add(reachBefore, (x) => x[key])) : null);
    // The calendar leaves out its small counts, so a total here can be lower than what happened. The page says so.
    const smallBelow = [...(reachNow ?? []), ...(reachBefore ?? [])].find((x) => x.smallBelow && (!chosen.country || x.key === chosen.country))?.smallBelow ?? null;
    // The calendar's own counts know the country and nothing else. For any other choice the list of changes is counted.
    const counted = service && !ofOverlap && !OF_CAMPAIGN.some((k) => k !== 'country' && chosen[k]);
    const lastChange = (c) => dayOf(about.get(c.ref)?.modified);
    const outside = list.filter((c) => c.source !== 'hcm').length;
    const organisations = [...Map.groupBy(list.filter((c) => c.organisation), (c) => c.organisation)].map(([name, own]) => {
      const its = known.filter((k) => k.a?.organisation === name || k.b?.organisation === name);
      return {
        name, campaigns: own.length, openOverlaps: its.filter((k) => waiting.includes(k)).length, settledOverlaps: its.filter((k) => k.settled).length, lastChange: own.map(lastChange).filter(Boolean).sort().at(-1) ?? null, next: own.map((c) => c.start).filter((d) => d > now).sort()[0] ?? null,
        changes: changes ? changes.filter((x) => isNow(x.day) && x.c?.organisation === name).length : null, countries: [...new Set(own.map((c) => countryName(countryKey(c))))].sort(), types: top(own.map((c) => typeName(c.type))), sources: top(own.map((c) => sourceName(c.source))),
      };
    }).sort((x, y) => y.campaigns - x.campaigns || x.name.localeCompare(y.name));
    const partners = {
      active: changes ? pair(orgsIn(isNow), whole ? orgsIn(isBefore) : null) : null, signedIn: from2('signedIn'), updatedLately: service ? { count: list.filter((c) => c.end >= now && isNow(lastChange(c))).length, of: list.filter((c) => c.end >= now).length } : null,
      campaignsAdded: counted ? from2('campaignsAdded') : changed((x) => x.what === 'CREATED'), campaignsUpdated: counted ? from2('campaignsUpdated') : changed((x) => x.what === 'UPDATED'), datesMoved: service ? changed(moved) : null,
      // Who makes the changes and what they change. One change can touch more than one thing.
      changedBy: changes && service ? top(changes.filter((x) => isNow(x.day) && x.by).map((x) => ({ hcm: 'HCM', partner: 'partners', admin: 'administrators' }[x.by] ?? 'the calendar'))) : null,
      whatChanged: changes && service ? top(changes.filter((x) => isNow(x.day)).flatMap((x) => [...new Set(x.fields.map((f) => FIELDS[f] ?? 'other'))])) : null,
      outsideHcm: { count: outside, of: list.length }, bySource: top(list.map((c) => sourceName(c.source))),
      organisations: organisations.slice(0, 12).map(({ name, campaigns: n, openOverlaps, lastChange: at }) => ({ name, campaigns: n, openOverlaps, lastChange: at })),
    };

    // With and without the calendar. Without it nobody would have been told, so an overlap that was settled goes on to its first day.
    // That side is an estimate. An overlap that closed for a reason nobody wrote down is counted as closed on both sides.
    const stands = (k, day, helped) => {
      const over = k.over && k.over <= day && k.over < k.begins;
      if (over && k.settled && helped) return 'settled';
      if (over && !k.settled) return 'closed';
      return k.begins <= day ? 'wentAhead' : 'waiting';
    };
    const dated = known.filter((k) => k.begins && k.found);
    const tally = (day, helped) => { const n = { waiting: 0, ...(helped ? { settled: 0 } : {}), wentAhead: 0, closed: 0 }; for (const k of dated) if (k.found <= day) n[stands(k, day, helped)] += 1; return n; };
    const eachDay = Array.from({ length: days }, (_, i) => addDays(from, i));
    const saved = dated.filter((k) => stands(k, now, true) === 'settled');
    const impact = flags && {
      estimate: true, withCalendar: tally(now, true), withoutCalendar: tally(now, false), runTogether: saved.filter((k) => k.how === 'run together').length, datesMoved: saved.filter((k) => k.how === 'dates moved').length, placesChanged: saved.filter((k) => k.how === 'places changed').length,
      // One district on one shared day is one district day.
      districtDaysFreed: saved.filter((k) => k.how !== 'run together').reduce((n, k) => n + (k.f.districtDays ?? (k.f.sharedAreas ?? k.places.length) * (k.f.sharedDays ?? k.shared?.days ?? 0)), 0),
      closedForUnknownReason: known.filter((k) => k.f.state === 'closed' && !k.cause).length, days: eachDay.map((day) => ({ day, withCalendar: tally(day, true), withoutCalendar: tally(day, false) })),
    };
    const combine = flags && { offered: both(known, step(['PROPOSE_COMBINE'])), accepted: both(known, step(['ACCEPT_COMBINE'])), declined: both(known, step(['DECLINE_COMBINE'])), waitingForAnswer: known.filter((k) => k.f.state === 'proposed').length, saidTogether: service ? changed((x) => x.together) : null };

    // Country by country: what is there, what waits, what is used, and the rules its overlaps are found with
    const rule = (key) => { const r = rules.get(key); return r ? { flagFrom: r.flagFromPct, strongFrom: r.strongFromPct, daysApart: r.windowDays, comparedBy: r.checkBoundaryType, busyFrom: r.busyAreaCampaigns, weights: { place: r.placeWeight, dates: r.datesWeight, type: r.typeWeight }, own: key !== NO_COUNTRY && r.appliesFrom !== 'DEFAULT' } : null; };
    const reachOf = (key) => { const x = reachNow?.find((y) => y.key === key); return x ? { calendarFiles: x.calendarFiles, calendarFeed: x.calendarFeed, subscribed: x.subscribed, emailsSent: x.emailsSent, signedIn: x.signedIn } : null; };
    const used = (reachNow ?? []).filter((x) => Object.values(x.events).some(Boolean)).map((x) => x.key);
    const byCountry = [...new Set([...list.map(countryKey), ...(narrowed ? [] : used)])].filter((key) => !chosen.country || key === chosen.country).map((key) => {
      const own = list.filter((c) => countryKey(c) === key);
      const its = known.filter((k) => [k.a, k.b].some((c) => c && countryKey(c) === key));
      return { key, name: countryName(key), campaigns: own.length, running: own.filter((c) => c.start <= now && c.end >= now).length, organisations: new Set(own.map((c) => c.organisation).filter(Boolean)).size, outsideHcm: own.filter((c) => c.source !== 'hcm').length, openOverlaps: its.filter((k) => waiting.includes(k)).length, strongOverlaps: its.filter((k) => waiting.includes(k) && k.f.strength === 'strong').length, settledOverlaps: its.filter((k) => k.settled).length, reach: reachOf(key), rules: rule(key) };
    }).sort((x, y) => y.openOverlaps - x.openOverlaps || y.campaigns - x.campaigns || x.name.localeCompare(y.name));

    // The calendar's website
    const site = !website.ever() ? null : (() => {
      const n = (name) => pair(website.sum(name, from, now), website.sum(name, earlier.from, earlier.to));
      const views = website.days('page_view', from, now);
      const opened = website.days('campaign_viewed', from, now);
      return {
        pageViews: n('page_view'), campaignsOpened: n('campaign_viewed'), filtersUsed: n('filter_applied'), calendarFiles: n('calendar_file_downloaded'), calendarLinks: n('calendar_link_opened'), subscriptions: n('subscription_created'),
        views: website.top('view', from, now), filters: website.top('filter', from, now).map((x) => ({ ...x, name: sourceName(typeName(x.name)) })), countries: website.top('country', from, now),
        // A number of a campaign that is no longer there says nothing to anyone, so it is left out.
        opened: website.top('campaign', from, now, 40).map((x) => ({ name: byRef.get(x.name)?.name, count: x.count })).filter((x) => x.name).slice(0, 8),
        days: Array.from({ length: days }, (_, i) => addDays(from, i)).map((day) => ({ day, pageViews: views.get(day) ?? 0, campaignsOpened: opened.get(day) ?? 0 })),
      };
    })();

    // Questions to the assistant
    const questionsAsked = readQuestions(new Date(startOf(earlier.from)).toISOString()).map((q) => ({ ...q, day: dayOf(Date.parse(q.at)) }));
    const good = (q) => ['answered', 'none_found', 'asked_back'].includes(q.outcome);
    const current = questionsAsked.filter((q) => isNow(q.day));
    // A place that is in no campaign is kept as it was typed, a known one with its region.
    const names = new Set(list.flatMap((c) => c.areas.flatMap((a) => [a.district, a.region, a.country, placeOf(a), [a.district, a.region, a.country].filter(Boolean).join(', '), [a.region, a.country].filter(Boolean).join(', ')])).filter(Boolean));
    const questions = {
      asked: both(questionsAsked, (q) => q.day), answered: both(questionsAsked.filter(good), (q) => q.day), helpful: { yes: current.filter((q) => q.useful === 1).length, no: current.filter((q) => q.useful === 0).length },
      costUsd: Math.round(current.reduce((n, q) => n + (q.cost ?? 0), 0) * 10000) / 10000,
      topics: top(current.map((q) => TOPICS[q.topic] ?? q.topic)), places: top(current.map((q) => q.place).filter((p) => names.has(p))), unknownPlaces: top(current.map((q) => q.place).filter((p) => p && !names.has(p))),
      missed: current.filter((q) => ['missed', 'failed', 'cut'].includes(q.outcome) || q.useful === 0).slice(0, 12).map((q) => ({ at: q.at, words: q.words })),
    };

    // The period in equal pieces, the same ones for every line
    const size = { 7: 1, 30: 5, 90: 10 }[days];
    const trend = Array.from({ length: days / size | 0 }, (_, i) => ({ from: addDays(from, i * size), to: i === (days / size | 0) - 1 ? now : addDays(from, (i + 1) * size - 1) })).map((p) => {
      const within = (day) => Boolean(day) && day >= p.from && day <= p.to;
      const n = (items, day) => items.filter((x) => within(day(x))).length;
      return { ...p, found: flags && n(known, (k) => k.found), decided: flags && n(known, step(DECIDED)), closed: flags && n(known.filter((k) => k.f.state === 'closed'), step(GONE)), campaignsChanged: changes && n(changes, (x) => x.day), questions: n(questionsAsked, (q) => q.day), pageViews: site && website.sum('page_view', p.from, p.to) };
    });

    // What the calendar holds
    const coming = list.filter((c) => c.end >= now);
    const months = new Map();
    for (const c of coming) for (const a of c.areas) for (let m = (a.start > now ? a.start : now).slice(0, 7); m <= a.end.slice(0, 7); m = addDays(`${m}-01`, 32).slice(0, 7)) {
      const key = `${m}|${a.placeKey}`;
      months.set(key, { place: placeOf(a), month: m, ids: (months.get(key)?.ids ?? new Set()).add(c.id) });
    }
    // Month by month: how many campaigns run, and for the fullest places how many in each month. A month is crowded from the number the country set.
    const nextMonths = Array.from({ length: 12 }, (_, i) => { const m = Number(now.slice(5, 7)) - 1 + i; return `${Number(now.slice(0, 4)) + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}`; });
    const runs = (x, m) => x.start.slice(0, 7) <= m && x.end.slice(0, 7) >= m;
    const byMonth = nextMonths.map((month) => ({ month, campaigns: coming.filter((c) => runs(c, month)).length, begin: coming.filter((c) => c.start > now && c.start.startsWith(month)).length, overlaps: waiting.filter((k) => k.begins.startsWith(month)).length }));
    const load = [...Map.groupBy(coming.flatMap((c) => c.areas.map((a) => ({ c, a }))), (x) => x.a.placeKey).values()].map((own) => {
      const inMonth = nextMonths.map((m) => new Set(own.filter((x) => runs(x.a, m)).map((x) => x.c.id)).size);
      return { place: placeOf(own[0].a), country: countryName(countryKey(own[0].c)), campaigns: new Set(own.map((x) => x.c.id)).size, organisations: new Set(own.map((x) => x.c.organisation).filter(Boolean)).size, openOverlaps: waiting.filter((k) => k.places.some((p) => p.placeKey === own[0].a.placeKey)).length, months: inMonth, organisationsByMonth: nextMonths.map((m) => new Set(own.filter((x) => runs(x.a, m)).map((x) => x.c.organisation).filter(Boolean)).size), crowdedFrom: rule(countryKey(own[0].c))?.busyFrom ?? null };
    }).sort((x, y) => Math.max(...y.months) - Math.max(...x.months) || y.campaigns - x.campaigns || x.place.localeCompare(y.place));
    const content = {
      campaigns: list.length, running: coming.filter((c) => c.start <= now).length, startIn30Days: coming.filter((c) => c.start > now && c.start <= addDays(now, 30)).length, completed: list.length - coming.length,
      byStage: top(list.map(stageOf)), byTag: top(list.flatMap((c) => about.get(c.ref)?.tags ?? []), 12), series: new Set(list.map((c) => about.get(c.ref)?.series).filter(Boolean)).size, districts: new Set(list.flatMap((c) => c.areas.map((a) => a.placeKey))).size,
      // How complete the entries are. Null when the calendar does not say.
      complete: service ? { of: coming.length, finalDates: coming.filter((c) => ['ongoing', 'confirmed'].includes(stageOf(c))).length, organisation: coming.filter((c) => c.organisation).length, plan: coming.filter((c) => about.get(c.ref)?.plan).length, steps: coming.filter((c) => about.get(c.ref)?.steps?.length).length, tags: coming.filter((c) => about.get(c.ref)?.tags?.length).length } : null,
      byMonth, load: { months: nextMonths, places: load.slice(0, 12) }, byType: top(list.map((c) => typeName(c.type)), 12),
      busiest: [...months.values()].filter((m) => m.ids.size > 1).map(({ ids, ...m }) => ({ ...m, campaigns: ids.size })).sort((x, y) => y.campaigns - x.campaigns || x.month.localeCompare(y.month) || x.place.localeCompare(y.place)).slice(0, 12),
    };
    const health = {
      withoutDistrict: narrowed ? null : withoutDistrict(),
      maybeTwice: findClashes(list, now).filter((k) => k.look === 'MAYBE_SAME_CAMPAIGN').slice(0, 8).map((k) => ({ a: k.campaigns[0].name, b: k.campaigns[1].name, place: placeOf(k.districts[0]) })),
      notCheckedLately: service ? coming.filter((c) => c.start > now && c.start <= addDays(now, SOON_DAYS) && lastChange(c) && lastChange(c) < addDays(now, -UNTOUCHED_DAYS)).sort((x, y) => x.start.localeCompare(y.start)).slice(0, 8).map((c) => ({ name: c.name, organisation: c.organisation, start: c.start, startsInDays: daysBetween(now, c.start), lastChange: lastChange(c), openOverlaps: waiting.filter((k) => k.a.id === c.id || k.b.id === c.id).length })) : [],
    };

    // What several numbers say together. Each finding carries its own numbers, and the choice that shows what is behind it.
    // The page writes the sentence. A finding is left out when there is nothing to say.
    const findings = [];
    const urgent = rows.filter((x) => x.when === 'now');
    if (flags && urgent.length) findings.push({ id: 'decide_now', overlaps: urgent.length, of: rows.length, strong: urgent.filter((x) => x.strength === 'strong').length, districtDays: urgent.reduce((n, x) => n + x.districtDays, 0), canStillMove: urgent.filter((x) => x.canStillMove.length).length, first: { names: [urgent[0].a.name, urgent[0].b.name], beginsInDays: urgent[0].beginsInDays, waitingDays: urgent[0].waitingDays }, show: 'decide', filter: {} });
    if (teams.length && (teams[0].open > 1 || teams.length > 1)) { const most = [...teams].sort((x, y) => y.open - x.open || x.firstInDays - y.firstInDays)[0]; findings.push({ id: 'teams_to_talk', sameTeam: most.a === most.b, ...most, show: 'decide', filter: {} }); }
    const crowded = load.map((x) => { const most = Math.max(...x.months); return { ...x, most, month: nextMonths[x.months.indexOf(most)], organisations: x.organisationsByMonth[x.months.indexOf(most)] }; }).filter((x) => x.most > 1 && (x.openOverlaps || (x.crowdedFrom && x.most >= x.crowdedFrom))).sort((x, y) => y.most - x.most || y.openOverlaps - x.openOverlaps)[0];
    if (crowded) findings.push({ id: 'crowded_place', place: crowded.place, month: crowded.month, campaigns: crowded.most, organisations: crowded.organisations, openOverlaps: crowded.openOverlaps, crowdedFrom: crowded.crowdedFrom, show: 'content', filter: { q: crowded.place.replace(',', '') } });
    const peak = [...byMonth].sort((x, y) => y.overlaps - x.overlaps)[0];
    if (peak?.overlaps > 1 && rows.length > 2) findings.push({ id: 'peak_month', month: peak.month, overlaps: peak.overlaps, of: rows.length, campaigns: peak.campaigns, begin: peak.begin, show: 'content', filter: {} });
    const old = health.notCheckedLately.filter((c) => c.openOverlaps);
    if (old.length) findings.push({ id: 'old_dates', campaigns: old.length, first: old[0], show: 'health', filter: { q: old[0].name } });
    if (impact && impact.withCalendar.settled) findings.push({ id: 'difference', settled: impact.withCalendar.settled, runTogether: impact.runTogether, datesMoved: impact.datesMoved, placesChanged: impact.placesChanged, districtDaysFreed: impact.districtDaysFreed, foundDaysAhead: overlaps.foundDaysAhead, estimate: true, show: 'impact', filter: {} });
    if (!narrowed && questions.unknownPlaces.length) findings.push({ id: 'asked_but_empty', place: questions.unknownPlaces[0].name, questions: questions.unknownPlaces[0].count, places: questions.unknownPlaces.length, show: 'questions', filter: {} });

    const say2 = (k) => k.f.names.filter(Boolean).join(' and ');
    const recent = [
      ...(changes ?? []).filter((x) => x.c?.name).map((x) => ({ ms: x.at, what: x.what === 'CREATED' ? 'added' : x.status === 'CANCELLED' || x.what === 'REMOVED' ? 'cancelled' : moved(x) ? 'moved' : 'updated', campaign: x.c.name, by: ['hcm', 'partner', 'admin'].includes(x.by) ? x.by : 'system', detail: moved(x) && x.c.start ? `now ${x.c.start} to ${x.c.end}` : null })),
      ...known.flatMap((k) => k.f.steps.map((s) => ({ ms: s.at, what: ['FOUND', 'REOPENED'].includes(s.what) ? 'overlap found' : GONE.includes(s.what) ? 'overlap closed' : [...DECIDED, 'PROPOSE_COMBINE', 'DECLINE_COMBINE'].includes(s.what) ? 'decided' : null, campaign: say2(k), by: [...DECIDED, 'PROPOSE_COMBINE', 'DECLINE_COMBINE'].includes(s.what) ? 'partner' : 'system', detail: { MARK_CLASH: 'dates must move', ACCEPT_COMBINE: 'both run together', PROPOSE_COMBINE: 'one team offered to run together', DECLINE_COMBINE: 'one team said no to running together' }[s.what] ?? (k.f.score !== null && ['FOUND', 'REOPENED'].includes(s.what) ? `score ${k.f.score}` : null) }))),
    ].filter((x) => x.what && x.ms && x.ms <= Date.now()).sort((x, y) => y.ms - x.ms).slice(0, 20).map(({ ms, ...x }) => ({ at: new Date(ms).toISOString(), ...x }));

    const activity = service ? (reachNow || reachBefore) && Object.entries(HAPPENED).map(([code, what]) => ({ what, ...pair(add(reachNow, (x) => x.events[code]), add(reachBefore, (x) => x.events[code])) })) : null;
    const head = { at: new Date().toISOString(), today: now, sample: config.sample, period: { days, from, to: now } };
    // What can be chosen, always counted over everything, so that a choice can be changed as well as taken back.
    const filters = {
      chosen, ignoredBy: [...(narrowed ? ['website', 'questions'] : []), ...(ofOverlap || OF_CAMPAIGN.some((k) => k !== 'country' && chosen[k]) ? ['reach', 'activity'] : [])],
      choices: {
        region: choices(everyone.flatMap((c) => [...new Set(c.areas.map(regionOf).filter(Boolean))].map((value) => ({ value })))), stage: choices(everyone.map((c) => ({ value: stageOf(c) }))),
        country: choices(everyone.map((c) => ({ value: countryKey(c), name: countryName(countryKey(c)) }))), type: choices(everyone.map((c) => ({ value: typeName(c.type) }))), source: choices(everyone.map((c) => ({ value: sourceName(c.source) }))),
        organisation: choices(everyone.map((c) => ({ value: c.organisation }))), strength: choices((allFlags ?? []).map((f) => ({ value: f.strength }))), state: choices((allFlags ?? []).map((f) => ({ value: f.state }))),
      },
    };
    const overview = {
      ...head, findings, calendar: reading() && { ...reading(), url: config.links.CALENDAR_URL || null }, missing: [...new Set([...missing, ...(site ? [] : ['website'])])], filters,
      decide: flags && { open: rows.length, firstInDays: rows.find((r) => r.beginsInDays >= 0)?.beginsInDays ?? null, byWhen: ['now', 'soon', 'later'].map((name) => ({ name, count: rows.filter((x) => x.when === name).length })), teams: teams.slice(0, 12), typePairs, rows: rows.slice(0, 20) },
      overlaps, combine, impact, trend, countries: byCountry, partners, reach: Object.fromEntries(['calendarFiles', 'calendarFeed', 'subscribed', 'unsubscribed', 'emailsSent'].map((k) => [k, from2(k)])), smallBelow, activity, website: site, questions, content, health, recent,
    };

    // Every campaign and every overlap behind the numbers: for search, for opening one, for a download and for playing the days back.
    const partOf = (c) => known.filter((k) => k.a?.id === c.id || k.b?.id === c.id);
    const records = {
      ...head, filters, cutShort: list.length > MOST_ROWS || known.length > MOST_ROWS,
      campaigns: list.slice(0, MOST_ROWS).map((c) => {
        const m = about.get(c.ref) ?? {};
        const its = partOf(c);
        return { id: c.id, pageId: c.ref ?? null, ...side(c), country: countryName(countryKey(c)), countryKey: countryKey(c), places: c.areas.slice(0, 40).map(placeOf), placeCount: c.areas.length, days: daysBetween(c.start, c.end) + 1, stage: stageOf(c) === 'not said' ? null : stageOf(c), tags: m.tags ?? [], plan: m.plan ?? null, series: m.series ?? null, steps: (m.steps ?? []).map((x) => ({ start: dayOf(x.start), end: dayPicked(x.end, zone, 'end'), what: x.what })), enteredBy: m.kind === 'hcm' ? 'HCM' : m.selfReported ? 'the partner, by hand or from a file' : m.kind ? 'another platform' : null, added: dayOf(m.added), lastChange: dayOf(m.modified), openOverlaps: its.filter((k) => waiting.includes(k)).length, overlaps: its.map((k) => k.f.pair) };
      }),
      overlaps: known.slice(0, MOST_ROWS).map((k) => ({
        id: k.f.pair ?? k.f.id, names: k.f.names, a: k.a ? { id: k.a.id, pageId: k.a.ref ?? null, ...side(k.a) } : null, b: k.b ? { id: k.b.id, pageId: k.b.ref ?? null, ...side(k.b) } : null, ...detail(k), places: k.places.slice(0, 40).map(placeOf), score: k.f.score, strength: k.f.strength, state: k.f.state,
        // For a closed one these are the days when it was flagged, not the dates the campaigns have now.
        start: k.f.state === 'closed' ? null : k.shared?.start ?? null, end: k.f.state === 'closed' ? null : k.shared?.end ?? null, sharedDays: k.f.state === 'closed' ? k.f.sharedDays ?? null : k.shared?.days ?? 0, gapDays: k.f.gapDays ?? 0, begins: k.begins, beginsInDays: k.begins ? daysBetween(now, k.begins) : null,
        found: k.found, over: k.over, how: k.how, withCalendar: k.begins && k.found ? stands(k, now, true) : null, withoutCalendar: k.begins && k.found ? stands(k, now, false) : null, decidedInDays: k.decidedAt ? Math.max(0, daysBetween(k.found, dayOf(k.decidedAt))) : null, easierToMove: byId.get(k.f.easierToMove)?.name ?? null,
        steps: k.f.steps.map((x) => ({ day: dayOf(x.at), side: x.side ?? null, what: STEPS[x.what] ?? String(x.what ?? '').toLowerCase().replaceAll('_', ' ') })),
      })),
      organisations: organisations.slice(0, MOST_ROWS), places: load.slice(0, MOST_ROWS), months: nextMonths,
    };
    return { overview, records };
  }

  function read(days, chosen) {
    const picked = Object.fromEntries(FILTERS.filter((k) => chosen[k]).map((k) => [k, chosen[k]]));
    const key = JSON.stringify([days, picked]);
    const old = kept.get(key);
    if (old && Date.now() - old.at < KEEP_MS) return old.work;
    if (kept.size >= MOST_KEPT) kept.clear();
    const work = build(days, picked);
    kept.set(key, { at: Date.now(), work });
    work.catch(() => kept.delete(key));
    return work;
  }
  // Kept for a moment, because one opening of the page and a question about it should show the same numbers.
  return {
    read: async (days = 30, chosen = {}) => (await read(days, chosen)).overview,
    records: async (days = 30, chosen = {}) => (await read(days, chosen)).records,
    forget: () => { kept.clear(); asked.clear(); },
  };
}
