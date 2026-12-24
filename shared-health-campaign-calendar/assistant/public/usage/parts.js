// What each part of the page says. A part gets the whole answer of GET v1/overview and returns what to show.
// null means "not known" and is written so. It is never shown as 0.
import { diseaseOf, GROUPS } from '../parts/disease.js';
import { bars, columns, dateLine, grid, inDays, parts, waits } from './charts.js';
import { STATE, match } from './rows.js';
import { count, date, el, first, known, month, num, plain, span, time, who } from './words.js';

const say = (text) => el('p', { class: 'say', text });
const none = (text) => el('p', { class: 'none', text });
const link = (text, onclick) => el('button', { type: 'button', class: 'link', text, onclick });
const fold = (id, name, ...inside) => el('details', { id }, el('summary', { text: name }), inside);
const pair = (...sides) => el('div', { class: 'halves' }, sides.map((s) => el('div', {}, s)));

// A few, then more in the same place when asked for.
function some(items, make, most, step = 20) {
  const now = items.length <= most + 2 ? items.length : most;
  const out = items.slice(0, now).map(make);
  const left = items.slice(now);
  if (left.length) out.push(el('li', { class: 'more' }, link(`Show ${num(Math.min(left.length, step))} more${left.length > step ? ` of ${num(left.length)}` : ''}`, (e) => { const next = some(left, make, step); e.target.closest('li').replaceWith(...next); next[0].tabIndex = -1; next[0].focus(); })));
  return out;
}
const list = (items, make, most = 5) => el('ul', { class: 'list' }, some(items, make, most));

// This period beside the same number of days before it. No arrows or percentages: the counts are small and would swing wildly.
function figures(d, lines) {
  if (lines.every(([, f]) => f?.now === 0 && f.before === 0)) return none(`Nothing in the last ${d.period.days * 2} days.`);
  if (lines.every(([, f]) => !known(f?.now) && !known(f?.before))) return none('These figures are not known yet.');
  const cell = (v) => el('td', { class: known(v) ? null : 'dim', text: num(v) });
  return el('table', { class: 'figures' }, el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, el('span', { class: 'sr', text: 'Figure' })), el('th', { scope: 'col', text: `Last ${d.period.days} days` }), el('th', { scope: 'col', text: 'Before that' }))),
    el('tbody', {}, lines.map(([name, f]) => el('tr', {}, el('th', { scope: 'row', text: name }), cell(f?.now ?? null), cell(f?.before ?? null)))));
}
const facts = (lines) => el('dl', { class: 'facts' }, lines.map(([name, v]) => el('div', {}, el('dt', { text: name }), el('dd', { class: known(v) ? null : 'dim', text: typeof v === 'string' ? v : num(v) }))));

const DISEASE = (x) => GROUPS[diseaseOf({ type: x.name })].colour;
const STAGES = [['planned', 'Planned'], ['confirmed', 'Confirmed'], ['ongoing', 'Running'], ['completed', 'Finished']];
const WHAT = { added: 'Added', updated: 'Changed', moved: 'Dates moved', cancelled: 'Cancelled', 'overlap found': 'Overlap found', 'overlap closed': 'Overlap closed', decided: 'Decided' };
const BY = { hcm: 'from HCM', partner: 'by a partner', admin: 'by an admin', system: 'by the calendar' };

// ---- Today
function decide(d, { go }) {
  const { rows, open } = d.decide;
  if (!rows.length) return none('Nothing waits for a decision.');
  const foot = (r) => el('p', { class: 'under' },
    [r.start ? `${count(r.sharedDays, 'shared day')}` : r.gapDays > 0 ? `${count(r.gapDays, 'day')} apart` : null, r.place && `${r.place}${r.morePlaces ? ` and ${r.morePlaces} more` : ''}`, known(r.score) && match(r)].filter(Boolean).join(', '), '. ',
    r.state === 'open' ? null : `${STATE[r.state] ?? first(r.state)}. `,
    r.canStillMove?.length === 1 ? `Only “${r.canStillMove[0].name}” can still move. ` : r.canStillMove?.length ? 'Both can still move. ' : null,
    link('See everything', () => go({ view: 'overlaps', open: r.id })));
  return [dateLine(rows.slice(0, 3), d.today, foot), open > 3 && link(`Show all ${num(open)} open overlaps`, () => go({ view: 'overlaps', open: null }))];
}
function teams(d, { go }) {
  const all = d.decide.teams ?? [];
  if (!all.length) return none('No two teams have an open overlap.');
  return list(all, (t) => el('li', { class: 'team' },
    el('div', { class: 'names' }, el('b', { text: who(t.a) }), el('b', { text: t.a === t.b ? 'two of its own campaigns' : who(t.b) })),
    el('p', { class: 'sub', text: `${count(t.open, 'open overlap')}${t.strong ? `, ${num(t.strong)} strong` : ''}. First ${inDays(t.firstInDays)}.` }),
    t.a && link('See them', () => go({ view: 'overlaps', open: null, organisation: t.a }))), 3);
}
// Several figures joined into one sentence each. Each leads to the place where it can be seen.
const WORTH = {
  crowded_place: (f, go) => [f.crowdedFrom && f.campaigns >= f.crowdedFrom ? `${f.place} gets crowded in ${month(f.month)}: ${count(f.campaigns, 'campaign')}` : `${f.place} has ${count(f.campaigns, 'campaign')} in ${month(f.month)}`, `From ${count(f.organisations, 'organisation')}, with ${count(f.openOverlaps, 'open overlap')}.`, 'See places', () => go({ view: 'places', open: null })],
  peak_month: (f, go) => [`${month(f.month)} is the month to watch`, `${num(f.overlaps)} of ${num(f.of)} open overlaps and ${count(f.begin, 'start')}.`, 'See months', () => go({ view: 'places', open: null })],
  old_dates: (f, go) => [`${count(f.campaigns, 'campaign')} may have old dates`, `Starting soon, not touched for 30 days. First: ${f.first.name}, ${inDays(f.first.startsInDays)}.`, 'See what to check', () => go({ view: 'campaigns', open: null, to: 'health' })],
  asked_but_empty: (f, go) => [`People ask about ${f.place}`, `${count(f.questions, 'question')}, and no campaign is listed there.`, 'See questions', () => go({ view: 'use', open: null, to: 'questions' })],
};
function worth(d, { go }) {
  const all = (d.findings ?? []).filter((f) => WORTH[f.id]);
  if (!all.length) return none('Nothing else stands out.');
  return el('ul', { class: 'list' }, all.map((f) => { const [title, text, button, to] = WORTH[f.id](f, go); return el('li', { class: 'entry' }, el('b', { text: title }), el('p', { class: 'sub', text }), link(button, to)); }));
}

// ---- Use
// The calendar service does not give out small counts, so they are missing from these totals.
const hiddenCounts = (d) => d.smallBelow && el('p', { class: 'sub', text: `Counts of 1 to ${d.smallBelow - 1} in a country are not shown, so a total can be lower than what happened.` });
const SETS = [{ key: 'pageViews', name: 'Pages opened', colour: 'var(--teal)' }];
function website(d) {
  const { website: w, reach: r } = d;
  const own = r && figures(d, [['Calendar files downloaded', r.calendarFiles], ['Times a followed calendar was fetched', r.calendarFeed], ['Followed a place by email', r.subscribed], ['Stopped following', r.unsubscribed], ['Emails sent', r.emailsSent]]);
  return [pair(
    w ? [w.days?.length > 1 ? columns(w.days, SETS, { full: (x) => `${date(x.day)}, ${count(x.campaignsOpened, 'campaign')} opened` }) : say('The chart starts on the second day.'), figures(d, [['Pages opened', w.pageViews], ['Campaigns opened', w.campaignsOpened], ['Filters used', w.filtersUsed], ['Added to an own calendar', w.calendarLinks]])]
      : [el('b', { text: 'The website sends no figures yet' }), el('p', { class: 'sub', text: 'Opened pages and campaigns are counted from the day the website starts to send them.' })],
    [el('h3', { text: 'Beyond the website' }), own || none('This part could not be read just now.'), own && hiddenCounts(d)]),
  w && fold('use-more', 'What people look at', el('div', { class: 'thirds' }, bars('Views', w.views, { name: (x) => `${first(x.name)} view` }), bars('Filters', w.filters), bars('Campaigns opened most', w.opened, { name: (x) => x.name }))),
  w && el('p', { class: 'sub', text: 'Counts of clicks, not of people.' })];
}
function questions(d) {
  const q = d.questions;
  return [pair(
    [figures(d, [['Questions', q.asked], ['Answered', q.answered]]), q.asked.now !== 0 && facts([['Marked useful', q.helpful?.yes ?? null], ['Marked not useful', q.helpful?.no ?? null], ...(q.costUsd > 0 ? [['Cost of the answers', q.costUsd < 0.01 ? 'less than US$0.01' : `US$${q.costUsd.toFixed(2)}`]] : [])]),
      q.missed.length > 0 && fold('missed', `Questions without an answer (${num(q.missed.length)})`, list(q.missed, (m) => el('li', { class: 'entry' }, el('span', { dir: 'auto', text: plain(m.words, names(d)) }), el('span', { class: 'sub', text: time(m.at) })), 5))],
    [q.unknownPlaces.length > 0 && bars('Asked about, but no campaign is listed there', q.unknownPlaces, { name: (x) => x.name, colour: () => 'var(--action)' }), q.topics.length > 0 && bars('Topics', q.topics), q.places.length > 0 && bars('Places', q.places, { name: (x) => x.name })])];
}

// ---- Places and time. A chosen square lists its campaigns right under the table, so the number and the list are seen together.
function places(d, { go, records }) {
  const under = el('div', { class: 'chosen-square', hidden: true });
  let square;
  const close = () => { under.hidden = true; square?.setAttribute('aria-expanded', 'false'); square?.focus(); };
  const show = (p, m, n, button) => {
    if (square === button && !under.hidden) return close();
    square?.setAttribute('aria-expanded', 'false'); square = button; button.setAttribute('aria-expanded', 'true');
    const its = (records?.campaigns ?? []).filter((c) => c.places.includes(p.place) && c.start.slice(0, 7) <= m && c.end.slice(0, 7) >= m).sort((a, b) => a.start.localeCompare(b.start));
    under.replaceChildren(el('div', { class: 'title-line' }, el('h3', { tabindex: '-1', text: `${p.place} in ${month(m)}: ${count(n, 'campaign')}` }), el('button', { type: 'button', class: 'ghost', text: 'Close', onclick: close })),
      el('ul', { class: 'list' }, its.map((c) => el('li', { class: 'entry' }, el('button', { type: 'button', class: 'name', text: c.name, onclick: () => go({ view: 'campaigns', open: c.id }) }), el('span', { class: 'sub', text: `${span(c.start, c.end)}, ${who(c.organisation)}${c.openOverlaps ? `, ${count(c.openOverlaps, 'open overlap')}` : ''}` })))),
      ...(its.length < n ? [el('p', { class: 'sub', text: `${its.length ? `${num(n - its.length)} more ${n - its.length === 1 ? 'is' : 'are'}` : 'They are'} not listed here. Search for the place to see all.` })] : []));
    under.hidden = false; under.querySelector('h3').focus({ preventScroll: true }); under.scrollIntoView({ block: 'nearest' });
  };
  return [grid(d.content, show), under];
}

// ---- Campaigns
function content(d, { go }) {
  const c = d.content; const f = c.complete;
  const stage = new Map((c.byStage ?? []).map((x) => [x.name, x.count]));
  const rest = (c.byStage ?? []).filter((x) => !STAGES.some(([k]) => k === x.name)).reduce((n, x) => n + x.count, 0);
  const filled = f && [['Final dates', f.finalDates], ['Organisation', f.organisation], ['Tags', f.tags], ['Steps', f.steps], ['Link to a plan', f.plan]].filter(([, n]) => known(n)).map(([name, n]) => ({ name, count: n }));
  return [parts([...STAGES.map(([k, name]) => ({ name, count: stage.get(k) ?? 0, colour: `var(--stage-${k})` })), ...(rest ? [{ name: 'Stage not given', count: rest, colour: 'var(--stage-unknown)' }] : [])]),
    pair(bars('By disease or type', c.byType, { name: (x) => x.name, colour: DISEASE, most: 8, open: (x) => go({ view: 'campaigns', open: null, type: x.name }) }),
      f?.of > 0 && [bars('How complete are those still to come?', filled, { of: f.of, name: (x) => x.name })])];
}
function health(d, { go }) {
  const h = d.health;
  if (!h.withoutDistrict && !h.maybeTwice.length && !h.notCheckedLately.length) return none(known(h.withoutDistrict) ? 'Nothing needs cleaning.' : 'Nothing found among these campaigns.');
  const find = (name) => go({ view: 'campaigns', open: null, q: name });
  return [
    h.notCheckedLately.length > 0 && el('div', {}, el('h3', { text: 'Starts soon, not changed for 30 days' }), list(h.notCheckedLately, (m) => el('li', { class: 'entry' }, el('button', { type: 'button', class: 'name', text: m.name, onclick: () => find(m.name) }), el('span', { class: 'sub', text: `${who(m.organisation)}. Starts ${inDays(m.startsInDays)}, last changed ${date(m.lastChange)}${m.openOverlaps ? `, ${count(m.openOverlaps, 'open overlap')}` : ''}` })), 4)),
    h.maybeTwice.length > 0 && el('div', {}, el('h3', { text: 'May be in the calendar twice' }), list(h.maybeTwice, (m) => el('li', { class: 'entry' }, el('b', { text: m.a }), el('b', { text: m.b }), el('span', { class: 'sub', text: m.place ?? 'Place not known' })), 3)),
    h.withoutDistrict > 0 && facts([['Campaigns without a district', h.withoutDistrict]])];
}
const recent = (d) => [d.missing.includes('changes') && el('p', { class: 'sub', text: 'Changes to campaigns could not be read just now. Only overlaps are listed.' }),
  d.recent.length ? list(d.recent, (r) => el('li', { class: 'entry' }, el('span', {}, el('b', { text: WHAT[r.what] ?? first(r.what) }), ' ', r.campaign), el('span', { class: 'sub', text: `${time(r.at)}, ${[BY[r.by], r.detail && first(plain(r.detail, names(d)))].filter(Boolean).join('. ')}` })), 5)
    : !d.missing.includes('changes') && none('Nothing has changed yet.')];

// ---- Overlaps and partners
function overlaps(d) {
  const o = d.overlaps; const b = o.decidedBeforeStart; const c = d.combine;
  return [say(!b ? 'How many were decided before they began is not known.' : b.of ? `${num(b.decided)} of ${num(b.of)} were decided before the campaigns began.` : 'No overlap has reached its start yet.'),
    figures(d, [['Found', o.found], ['Decided by the owners', o.decided], ['Agreed to run together', o.agreed], ['Closed by the calendar itself', o.closedByItself]]),
    facts([['Usual time to decide', known(o.medianDaysToDecide) ? count(o.medianDaysToDecide, 'day') : null], ['Usually found ahead of the start', known(o.foundDaysAhead) ? count(o.foundDaysAhead, 'day') : null], ...(c ? [['Offers to run together without an answer', c.waitingForAnswer], ...(c.saidTogether ? [['Campaigns changed or deleted to deliver together', c.saidTogether.now]] : [])] : [])])];
}
const TREND = [{ key: 'found', name: 'Found', colour: 'var(--soon-mark)' }, { key: 'decided', name: 'Decided by the owners', colour: 'var(--good)' }];
const stretch = (x) => (x.from === x.to ? date(x.from, false) : `${date(x.from, false)} to ${date(x.to, false)}`);
function partners(d) {
  const p = d.partners;
  return [say(!p.outsideHcm ? 'How many campaigns come from outside HCM is not known.' : !p.outsideHcm.of ? 'No campaign is in the calendar yet.' : p.outsideHcm.count ? `${num(p.outsideHcm.count)} of ${num(p.outsideHcm.of)} campaigns come from outside HCM.` : 'No campaign comes from outside HCM yet.'),
    pair([p.bySource.length > 0 && bars('Where campaigns come from', p.bySource, { name: (x) => x.name }), p.updatedLately && facts([['Not finished and changed in this period', `${num(p.updatedLately.count)} of ${num(p.updatedLately.of)}`]])],
      figures(d, [['Organisations that added or changed a campaign', p.active], ['Signed in', p.signedIn], ['Campaigns added', p.campaignsAdded], ['Campaigns changed', p.campaignsUpdated], ['Dates moved', p.datesMoved]])), hiddenCounts(d)];
}

// The website's visits, counted by Google Analytics and shown as its own report. Its address is a setting of this service.
function visits(d) {
  return [el('div', { class: 'report' }, el('iframe', { src: d.report, title: 'Website visits, from Google Analytics', loading: 'lazy', allowfullscreen: true, sandbox: 'allow-storage-access-by-user-activation allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox' })),
    el('p', { class: 'sub' }, 'Counted by Google Analytics. The dates are chosen inside the report; the period and filters of this page do not change it. ', el('a', { href: d.report.replace('/embed/', '/'), target: '_blank', rel: 'noopener', text: 'Open the report' }))];
}

// needs: other parts of the answer it is drawn from. without: it is drawn although its own part is missing.
export const PARTS = [
  { id: 'decide', title: 'What has to be decided first?', draw: decide },
  { id: 'teams', from: 'decide', title: 'Which teams have to talk?', draw: teams },
  { id: 'worth', from: 'content', title: 'Also worth a look', draw: worth },
  { id: 'waiting', from: 'decide', title: 'Which ones have waited longest?', about: 'Days since the overlap was found, without a decision.', draw: (d, { go }) => waits(d.decide.rows, (r) => go({ view: 'overlaps', open: r.id })) },
  { id: 'overlaps', title: 'Are they decided in time?', draw: overlaps },
  { id: 'trend', title: 'How did it go in this period?', draw: (d) => columns(d.trend, TREND, { label: stretch }) },
  { id: 'places', from: 'content', title: 'Where and when does it get busy?', about: 'Campaigns in each district and month. The darkest squares are crowded by the country’s own rule. Choose a square to see its campaigns.', draw: places },
  { id: 'content', title: 'What is in the calendar?', draw: content },
  { id: 'health', title: 'What should be checked?', draw: health },
  { id: 'recent', title: 'What changed lately?', draw: recent },
  { id: 'partners', title: 'Are partners joining?', draw: partners },
  { id: 'website', title: 'Is the calendar used?', without: true, draw: website },
  { id: 'visits', from: 'report', title: 'Who visits the website?', draw: visits },
  { id: 'questions', title: 'What do people ask the assistant?', draw: questions },
  { id: 'activity', title: 'Everything the calendar did', draw: (d) => fold('all-activity', `Show all ${num(d.activity.length)} counts`, [figures(d, d.activity.map((x) => [x.what, x])), hiddenCounts(d)]) },
];
export const names = (d) => new Set([...(d.filters?.choices.organisation ?? []).map((o) => o.name), ...(d.partners?.organisations ?? []).map((o) => o.name), ...(d.decide?.rows ?? []).flatMap((r) => [r.a.organisation, r.b.organisation])].filter(Boolean));

// The four numbers that make sense alone.
export function glance(d) {
  const c = d.content; const p = d.partners;
  return [[c?.campaigns, 'in the calendar'], [c?.running, 'running today'], [c?.startIn30Days, 'start in 30 days'], [p?.active?.now, 'organisations with new or changed campaigns']].map(([n, text]) => el('div', {}, el('dt', { text: first(text) }), el('dd', { class: known(n) ? null : 'dim', text: num(n) })));
}
// The one sentence that says whether somebody has to do something today.
export function headline(d) {
  if (d.content?.campaigns === 0) return Object.keys(d.filters?.chosen ?? {}).length ? 'No campaign fits these filters.' : 'The calendar has no campaigns yet.';
  if (!known(d.decide?.open)) return 'How the calendar is doing';
  const { open, rows, firstInDays: f } = d.decide;
  if (!open) return 'No overlap needs a decision.';
  const urgent = rows.filter((r) => r.when === 'now').length;
  const begun = rows.filter((r) => known(r.beginsInDays) && r.beginsInDays < 0).length;
  const start = begun ? ` ${begun === 1 ? 'One has' : `${num(begun)} have`} already begun.` : known(f) ? ` The first begins ${f === 0 ? 'today' : inDays(f)}.` : '';
  if (urgent) return `${urgent === open ? count(open, 'overlap') : `${num(urgent)} of ${count(open, 'open overlap')}`} ${urgent === 1 ? 'needs' : 'need'} a decision now.${start}`;
  return `${count(open, 'overlap')} ${open === 1 ? 'is' : 'are'} open, none urgent.${start}`;
}
