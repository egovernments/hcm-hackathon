// Answers plain questions without AI: used when Claude has no key, is down or is over its limit.
// It reads places, types and dates it knows, and shows the calendar. It never pretends to understand more.
import { readFileSync } from 'node:fs';
import { addDays } from '../dates.js';
import { clean, longDay, MONTHS } from './words.js';

const { types: TYPES } = JSON.parse(readFileSync(new URL('../../knowledge/types.json', import.meta.url), 'utf8'));
const pad = (n) => String(n).padStart(2, '0');
const monthEnd = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const has = (text, phrase) => ` ${text} `.includes(` ${phrase} `);

export function readPeriod(raw, now) {
  const iso = [...raw.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g)].map((m) => m[0]);
  if (iso.length > 1) return { from: iso[0], to: iso[1], exact: true };
  const text = clean(raw);
  const [year, month] = now.split('-').map(Number);
  const names = MONTHS.map((m) => m.toLowerCase());
  const at = (word) => names.findIndex((m) => m === word || (word.length >= 3 && m.startsWith(word))) + 1;
  const yearFor = (m, given) => (given ? Number(given) : m < month ? year + 1 : year);
  const range = text.match(/\b(\d{1,2}) (?:(?:to|and|till|until|se) )?(\d{1,2}) ([a-z]{3,9})(?: (\d{4}))?\b/);
  if (range && at(range[3]) && Number(range[1]) <= Number(range[2])) {
    const m = at(range[3]);
    const y = yearFor(m, range[4]);
    if (Number(range[2]) <= monthEnd(y, m) && Number(range[1]) > 0) return { from: `${y}-${pad(m)}-${pad(range[1])}`, to: `${y}-${pad(m)}-${pad(range[2])}`, exact: true };
  }
  const whole = (y, m) => ({ from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${monthEnd(y, m)}` });
  if (has(text, 'this month')) return whole(year, month);
  if (has(text, 'next month')) return month === 12 ? whole(year + 1, 1) : whole(year, month + 1);
  if (has(text, 'today')) return { from: now, to: now };
  if (has(text, 'this week')) return { from: now, to: addDays(now, 6) };
  if (has(text, 'next week')) return { from: addDays(now, 7), to: addDays(now, 13) };
  const next = text.match(/\bnext (\d{1,3}) (day|week|month)s?\b/);
  if (next) return { from: now, to: addDays(now, Number(next[1]) * { day: 1, week: 7, month: 30 }[next[2]]) };
  const named = text.match(new RegExp(`\\b(${names.join('|')})(?: (\\d{4}))?\\b`));
  if (named && !(named[1] === 'may' && /\bmay (i|we|be)\b/.test(text))) return whole(yearFor(at(named[1]), named[2]), at(named[1]));
  return {};
}

const OVERLAP = /\b(clash|clashes|clashing|overlap|overlaps|conflict|conflicts|collide|same time|same days|takra)\b/;
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Said only when nothing overlaps, so that the overlaps stay the answer.
function closeBy({ totalClashes, closeButNoSharedDay: close }) {
  if (totalClashes || !close) return '';
  const [k] = close.pairs;
  return close.total === 1 ? ` But two run close together in ${k.district}: ${k.first} ends on ${k.firstEnds}, and ${k.next} starts on ${k.nextStarts}, ${count(k.daysApart, 'day')} apart.`
    : ` But ${close.total} pairs of campaigns run close together, within 14 days of each other.`;
}

export const saysHere = (question) => /\b(here|this (country|place|state|district|region))\b/.test(clean(question));
export async function simpleAnswer(question, tools, help, known = {}) {
  const text = clean(question);
  const spots = tools.places.filter((p) => has(text, clean(p.name))).sort((a, b) => clean(b.name).length - clean(a.name).length);
  // These ask about the whole calendar, so the place of the last question does not carry over.
  const wholeByNature = /\b(where|kahan|changed|changes|moved)\b/.test(text);
  const everywhere = /\b(everywhere|all places|any place|whole calendar)\b/.test(text);
  const best = spots.filter((p) => clean(p.name).length === clean(spots[0]?.name).length);
  const place = everywhere ? undefined : best.length > 1 && best.some((p) => has(text, clean(p.label))) ? best.find((p) => has(text, clean(p.label))).label : best[0]?.label ?? (wholeByNature ? undefined : known.place);
  const type = TYPES.flatMap((t) => t.words.map((w) => ({ t, w: clean(w) }))).filter((x) => has(text, x.w)).sort((a, b) => b.w.length - a.w.length)[0]?.t.name;
  const period = readPeriod(question, tools.today);
  const dates = period.from ? { from: period.from, to: period.to } : {};
  const where = place ?? (known.everywhere || everywhere ? 'everywhere' : null);
  const names = tools.run.calendar_overview().tell.districtsWithMostRunningOrUpcoming.slice(0, 4).map((d) => d.district);
  const base = { ...(place ? { place } : {}), ...(type ? { type } : {}), ...dates };
  const say = (reply, result, extra = {}) => ({ text: reply, views: result?.view ? [result.view] : [], choices: [], ...extra, known: { place, everywhere: where === 'everywhere' } });
  const askWhere = () => ({ text: 'Where?', views: [], choices: [...names, 'Everywhere'], known, asked: true });
  if (known.missing && !place && !everywhere && saysHere(question)) return { text: `No campaign in this calendar is in ${known.missing} yet.`, views: [], choices: ['Everywhere'], known: {}, asked: true };
  const failed = (r) => say(`${r.tell.problem}.`, null, { choices: (r.tell.didYouMean ?? r.tell.choose ?? r.tell.typesInCalendar ?? []).slice(0, 4) });

  // Campaigns named in the question. The longest name wins, so "Polio round 1" is not read as "Polio".
  const named = tools.all.filter((c) => clean(c.name).length > 4 && has(text, clean(c.name))).sort((a, b) => clean(b.name).length - clean(a.name).length).filter((c, i, list) => !list.slice(0, i).some((x) => clean(x.name).includes(clean(c.name))));
  if (named.length && OVERLAP.test(text)) {
    const r = tools.run.overlap_details({ first: named[0].name, ...(named[1] ? { second: named[1].name } : {}) });
    if (r.tell.problem) return failed(r);
    const [k] = r.tell.overlaps;
    return say(k ? `${r.tell.overlapsNow === 1 ? `${k.campaigns.map((c) => c.name).join(' and ')} overlap` : `${r.tell.campaign} has ${count(r.tell.overlapsNow, 'overlap')}`}.${r.tell.overlapsNow === 1 && k.score ? ` Score ${k.score}: ${k.strength}. ${k.decision[0].toUpperCase()}${k.decision.slice(1)}.` : ''}` : named[1] ? `They do not overlap: ${r.tell.whyThereIsNone}.` : `${r.tell.campaign} has no overlaps.`, r);
  }
  if (/\b(score|scored|rules?|worked out|calculated|decided|count as)\b/.test(text) && (OVERLAP.test(text) || /\brules?\b/.test(text)) && /^(how|what|which)\b/.test(text)) {
    const r = await tools.run.overlap_rules(place ? { place } : {});
    if (!r.tell.problem) return say(`Two campaigns are compared when they share a place and are at most ${r.tell.mostDaysApart} days apart. Points: same places ${r.tell.pointsForSamePlaces}, same days ${r.tell.pointsForSameDays}, same type ${r.tell.pointsForSameType}. From ${r.tell.overlapFromScore} of 100 it is an overlap, from ${r.tell.strongFromScore} a strong one.`, null);
  }
  const how = /^(how (do|can|to|does|are hcm|hcm)|what is (a|this|the)\b|who can|can i (add|see|speak)|what can|what do i do|why)/.test(text) || /\b(add|sign in|login|import|csv|excel|spreadsheet|subscribe|openstreetmap)\b/.test(text);
  if (how && !(period.exact && place)) {
    const [entry] = help.search(question, 1);
    if (entry) return say(entry.text, null, { looked: ['search_help'] });
  }
  if (/\b(organisations?|organizations?|partners?|ngos?|who works|who else)\b/.test(text) && !named.length) {
    const r = tools.run.organisations(base);
    if (r.tell.problem) return failed(r);
    return say(r.tell.organisations ? `${count(r.tell.organisations, 'organisation')} ${place ? `in ${r.tell.place}` : 'on the whole calendar'}: ${r.tell.list.slice(0, 4).map((o) => `${o.name} (${o.campaigns})`).join(', ')}${r.tell.organisations > 4 ? ' and others' : ''}.` : 'No organisation is named for these campaigns.', r);
  }
  if (period.from && /\b(which|what|where) (districts?|places?)\b.*\b(free|empty|available|no campaigns?|without (a |any )?campaigns?|nothing)\b|\bfree (districts?|places?)\b/.test(text)) {
    const r = await tools.run.free_places(base);
    if (r.tell.problem) return failed(r);
    return say(`${r.tell.freeDistricts} of ${count(r.tell.districtsLookedAt, 'district')} ${r.tell.freeDistricts === 1 ? 'is' : 'are'} free ${place ? `in ${r.tell.place} ` : ''}from ${r.tell.from} to ${r.tell.to}${r.tell.free.length ? `: ${r.tell.free.slice(0, 6).join(', ')}${r.tell.freeDistricts > 6 ? ' and others' : ''}` : ''}.`, r);
  }
  if (/\b(agenda|day by day|begins?|starts?|starting|ends|ending|what is on|whats on|what s on|what happens|what is happening|happening this week)\b/.test(text) && !named.length && !/\b(free|clash|overlap)/.test(text)) {
    const r = tools.run.whats_on(base);
    if (r.tell.problem) return failed(r);
    return say(`${place ? `In ${r.tell.place}` : 'In the whole calendar'}, from ${r.tell.from} to ${r.tell.to}: ${count(r.tell.campaignsOnInThisTime, 'campaign')} on, ${r.tell.begin} ${r.tell.begin === 1 ? 'begins' : 'begin'} and ${r.tell.end} ${r.tell.end === 1 ? 'ends' : 'end'}.`, r);
  }
  if (period.exact && /\b(free|plan|planning|planned|can we|can i|available|possible|okay|ok|run)\b/.test(text)) {
    if (!place) return askWhere();
    const r = await tools.run.check_dates({ ...base });
    if (r.tell.problem) return failed(r);
    const dayText = `${longDay(period.from)} to ${longDay(period.to)}`;
    const near = r.view.after ?? r.view.before;
    const byDays = r.view.checkedBy === 'dates' && !type ? ' This compares only days. Name the kind of campaign to use the calendar’s own check.' : '';
    const [wait] = r.view.moves ?? [];
    if (wait) return say(`${dayText} are the days of round ${wait.hit} of a ${wait.type} campaign in ${r.tell.place}. If that team waits, ${count(wait.moved.length, 'round')} ${wait.moved.length === 1 ? 'starts' : 'start'} later.${near ? ` The nearest free dates are ${longDay(near.start)} to ${longDay(near.end)}.` : ''}`, r);
    return say(r.tell.free ? `${dayText} is free in ${r.tell.place}: no overlap with another campaign in this calendar.${byDays}` : `${dayText} overlaps with ${count(r.tell.meets, 'campaign')} in ${r.tell.place}.${near ? ` The nearest free dates are ${longDay(near.start)} to ${longDay(near.end)}.` : ''}`, r);
  }
  if (/\b(changed|changes|moved|what is new|whats new|what s new|new this week|updates)\b/.test(text)) {
    const r = await tools.run.what_changed({ ...(place ? { place } : {}), ...(type ? { type } : {}), ...(period.from && period.from <= tools.today && !has(text, 'this week') ? { since: period.from } : {}) });
    if (r.tell.problem) return failed(r);
    return say(`${r.tell.total ? count(r.tell.total, 'change') : 'No changes'} ${place ? `in ${place}` : 'in the whole calendar'} since ${r.tell.since}.`, r);
  }
  const need = text.match(/\b(\d{1,3}) (?:free )?(day|week)s?\b/);
  if ((/\b(when|free|available)\b/.test(text) && need || /\b(free|available)\b/.test(text)) && !period.exact) {
    if (!place) return askWhere();
    // Without a number of days, a usual campaign week is taken and said.
    const days = need ? Number(need[1]) * (need[2] === 'week' ? 7 : 1) : 5;
    const r = await tools.run.find_free_days({ place, ...(type ? { type } : {}), days: String(days), ...(period.from && !/\bnext \d/.test(text) ? dates : {}) });
    if (r.tell.problem) return failed(r);
    return say(r.tell.total ? `${r.tell.place} has ${count(r.tell.total, 'free stretch', 'free stretches')} of ${count(days, 'day')} or more from ${r.tell.from} to ${r.tell.to}.` : `${r.tell.place} has no ${count(days, 'day')} free in a row from ${r.tell.from} to ${r.tell.to}.`, r);
  }
  if (OVERLAP.test(text) && /\b(over|past|settled|closed|ended|gone)\b/.test(text)) {
    const r = tools.run.find_clashes({ ...base, decision: 'over' });
    if (r.tell.problem) return failed(r);
    return say(`${r.tell.overlapsThatAreOver ? count(r.tell.overlapsThatAreOver, 'overlap') : 'No overlaps'} ${place ? `in ${r.tell.place}` : 'in the whole calendar'} ${r.tell.overlapsThatAreOver === 1 ? 'is' : 'are'} over.`, r);
  }
  if (OVERLAP.test(text)) {
    if (!where) return askWhere();
    const r = tools.run.find_clashes(base);
    if (r.tell.problem) return failed(r);
    const strong = r.tell.byStrength?.strong;
    return say(`${r.tell.totalClashes ? count(r.tell.totalClashes, 'overlap') : 'No overlaps'}${strong ? ` (${strong} strong)` : ''}${type ? ` with ${type}` : ''} ${place ? `in ${r.tell.place}` : 'in the whole calendar'}${r.tell.to ? ` from ${r.tell.from} to ${r.tell.to}` : ' from today on'}.${closeBy(r.tell)}`, r);
  }
  if (named.length === 1 && !/\b(how many|where|which)\b/.test(text)) {
    const history = /\b(history|happened|before|story)\b/.test(text);
    const r = history ? await tools.run.campaign_history({ name: named[0].name }) : tools.run.campaign_details({ name: named[0].name });
    if (r.tell.problem) return failed(r);
    return say(history && !r.tell.total ? `Nothing is written down yet for ${r.tell.campaign}.` : history ? `${count(r.tell.total, 'step')} so far for ${r.tell.campaign}.${r.tell.steps[0] ? ` The last one, on ${r.tell.steps[0].on}: ${r.tell.steps[0].what}.` : ''}` : `${r.tell.name} runs from ${r.tell.starts} to ${r.tell.ends} in ${count(r.tell.districtsInAll, 'district')}${r.tell.organisation ? `, by ${r.tell.organisation}` : ''}.${r.tell.dates === 'not final yet' ? ' Its dates are not final yet.' : ''}`, r, { links: r.links ?? [] });
  }
  if (/\b(busy|busiest|crowded|most campaigns)\b/.test(text)) {
    const r = tools.run.busy_places(base);
    if (r.tell.problem) return failed(r);
    const [most] = r.tell.busiest;
    return say(most ? `${most.district} in ${most.month} has the most: ${count(most.campaigns, 'campaign')}.` : 'No campaigns in that time.', r);
  }
  const asksCampaigns = /\b(campaign|campaigns|running|coming|upcoming|planned|happening|how many|which|who|where|show|list|kitne|kahan|kaun)\b/.test(text);
  if (asksCampaigns || type || spots.length || everywhere || period.from) {
    if (!where && !type && !/\bwhere|kahan|confirmed|final|fixed\b/.test(text)) return askWhere();
    const dates = /\bnot (yet )?(confirmed|final|fixed)\b/.test(text) ? 'planned' : has(text, 'confirmed') ? 'confirmed' : undefined;
    const when = /\b(running|happening|now|chal)\b/.test(text) && !period.from ? 'running' : /\b(coming|upcoming)\b/.test(text) ? 'upcoming' : undefined;
    const r = tools.run.find_campaigns({ ...base, ...(when ? { when } : {}), ...(dates ? { dates } : {}) });
    if (r.tell.problem) return failed(r);
    const kind = `${when ? `${when} ` : ''}${type ? `${type} ` : ''}${{ planned: 'not yet confirmed ', confirmed: 'confirmed ' }[dates] ?? ''}`;
    const span = r.tell.from ? ` from ${r.tell.from} to ${r.tell.to}` : '';
    const near = r.tell.elsewhereInTheSameRegion;
    const around = !r.tell.total && near?.total ? ` ${count(near.total, 'campaign')} elsewhere in ${near.region}.` : '';
    return say(`${r.tell.total ? r.tell.total : 'No'} ${kind}${r.tell.total === 1 ? 'campaign' : 'campaigns'} ${place ? `in ${r.tell.place}` : 'in the whole calendar'}${span}.${around}`, r, around ? { choices: [`${type ?? 'Campaigns'} in ${near.region}`] } : {});
  }
  const [entry] = help.search(question, 1);
  return entry ? say(entry.text, null, { looked: ['search_help'] }) : say('I could not read that. Try a place, a type of campaign or a month.', null, { choices: ['What is running now?', 'Any overlaps?', 'What can you do?'], missed: true });
}
