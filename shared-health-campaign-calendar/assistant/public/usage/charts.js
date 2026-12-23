// The drawings of the page. Each one answers one question, and every number in it can also be read as text.
import { diseaseOf, GROUPS } from '../parts/disease.js';
import { badge, iso, num as day } from '../parts/time.js';
import { count, date, el, first, known, month, num, span, spanShort, UNKNOWN, who } from './words.js';

// ---- One small box with the exact numbers, for the mouse and for the keyboard
const box = el('div', { id: 'tip', role: 'tooltip', hidden: true });
document.body.append(box);
function place(node) {
  const at = node.getBoundingClientRect();
  const own = box.getBoundingClientRect();
  const left = Math.min(Math.max(8, at.left + at.width / 2 - own.width / 2), innerWidth - own.width - 8);
  const above = at.top - own.height - 8;
  box.style.cssText = `left:${left}px;top:${above < 8 ? at.bottom + 8 : above}px`;
}
const hideTip = () => { box.hidden = true; };
addEventListener('scroll', hideTip, { passive: true, capture: true });
addEventListener('keydown', (e) => { if (e.key === 'Escape') hideTip(); });
export function tip(node, title, ...lines) {
  const show = () => {
    box.replaceChildren(el('b', { text: title }), ...lines.filter(Boolean).map((text) => el('span', { text })));
    box.hidden = false; place(node);
  };
  node.addEventListener('pointerenter', show); node.addEventListener('focus', show);
  node.addEventListener('pointerleave', hideTip); node.addEventListener('blur', hideTip); node.addEventListener('click', hideTip);
  return node;
}

// ---- Words for urgency. Red is used for "now" only.
export const URGENT = { now: 'Decide now', soon: 'Soon', later: 'Later' };
export const urgency = (when, text = URGENT[when]) => el('span', { class: `tag ${when ?? 'later'}`, text });
export const inDays = (n) => (!known(n) ? 'start not known' : n < 0 ? 'has begun' : n === 0 ? 'begins today' : `in ${count(n, 'day')}`);

// ---- Several overlaps on one line of dates, so that the eye sees which comes first and how much is shared
const DAY_STEPS = [1, 2, 7, 14, 28];
function ticks(from, to) {
  const step = DAY_STEPS.find((s) => (to - from) / s <= 6);
  if (step) return Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step);
  const out = [];
  for (let d = new Date(`${iso(from).slice(0, 7)}-01T00:00:00Z`); d.getTime() / 864e5 <= to; d.setUTCMonth(d.getUTCMonth() + 1)) if (d.getTime() / 864e5 >= from) out.push(d.getTime() / 864e5);
  return out.filter((_, i) => i % Math.ceil(out.length / 6) === 0);
}
export function dateLine(rows, today, foot) {
  const ends = rows.flatMap((r) => [r.a.end, r.b.end]).filter(Boolean).map(day);
  const from = day(today);
  const to = Math.max(from + 13, ...ends) + 1;
  const at = (n) => ((Math.min(Math.max(n, from), to) - from) / (to - from)) * 100;
  const area = (s, e) => `left:${at(s)}%;width:${Math.max(0, at(e) - at(s))}%`;
  const lane = (c) => el('div', { class: 'lane' },
    el('div', { class: 'lane-name' }, badge(c, 16), el('span', {}, el('b', { text: c.name }), el('span', { class: 'sub', text: `${spanShort(c.start, c.end)}, ${who(c.organisation)}` }))),
    el('div', { class: 'track' }, tip(el('i', { class: 'bar', style: `${area(day(c.start), day(c.end) + 1)};--c:${GROUPS[diseaseOf(c)].colour};--t:${GROUPS[diseaseOf(c)].tint}` }), c.name, span(c.start, c.end), who(c.organisation))));
  // The days both share, or the few days that lie between them.
  const joined = (r) => {
    if (r.start && r.end) return el('i', { class: 'shared', style: area(day(r.start), day(r.end) + 1) });
    const [x, y] = [r.a, r.b].sort((p, q) => p.start.localeCompare(q.start));
    return r.gapDays > 0 ? el('i', { class: 'shared apart', style: area(day(x.end) + 1, day(y.start)) }) : null;
  };
  return el('div', { class: 'dateline' },
    el('div', { class: 'axis', 'aria-hidden': 'true' }, el('div', { class: 'track' }, ticks(from, to - 1).filter((n) => at(n) < 93).map((n) => el('span', { style: `left:${at(n)}%`, text: n === from ? 'Today' : date(iso(n), false) })))),
    el('ol', {}, rows.map((r) => el('li', {}, el('div', { class: 'over' }, urgency(r.when), el('b', { text: `Begins ${inDays(r.beginsInDays).replace('begins ', '').replace('has begun', 'before today')}` }), el('span', { class: 'sub', text: waited(r, 'waiting ') })),
      el('div', { class: 'lanes' }, lane(r.a), lane(r.b), el('div', { class: 'both', 'aria-hidden': 'true' }, joined(r))), foot(r)))));
}

const waited = (r, before = '') => (!known(r.waitingDays) ? 'waiting time not known' : r.waitingDays === 0 ? 'found today' : `${before}${count(r.waitingDays, 'day')}`);

// ---- How long each open overlap has waited, the longest first
export function waits(rows, open) {
  if (!rows.length) return el('p', { class: 'none', text: 'No open overlap to show.' });
  const sorted = [...rows].sort((p, q) => (q.waitingDays ?? -1) - (p.waitingDays ?? -1));
  const most = sorted[0].waitingDays ?? 0;
  return el('ol', { class: most ? 'waits' : 'waits fresh' }, sorted.slice(0, 6).map((r) => el('li', {},
    el('button', { type: 'button', class: 'name', text: `${r.a.name} and ${r.b.name}`, onclick: () => open(r) }),
    el('span', { class: 'track', 'aria-hidden': 'true' }, r.waitingDays > 0 && el('i', { class: r.when, style: `width:${(r.waitingDays / most) * 100}%` })),
    el('b', { class: known(r.waitingDays) ? null : 'dim', text: known(r.waitingDays) ? waited(r) : UNKNOWN }),
    el('span', { class: 'when' }, urgency(r.when), el('span', { class: 'sub', text: `Begins ${inDays(r.beginsInDays).replace('begins ', '').replace('has begun', 'before today')}` })))));
}

// ---- Districts by month, under the total of every month
export function grid({ load, byMonth }, open) {
  if (!load?.places.length) return el('p', { class: 'none', text: 'No campaign with a district is ahead.' });
  const short = (m) => month(m).slice(0, 3);
  const most = Math.max(1, ...byMonth.map((m) => m.campaigns));
  const totals = new Map(byMonth.map((m) => [m.month, m]));
  // Empty months at the end say nothing, so the table stops after the last busy one, but shows half a year at least.
  const busy = load.months.findLastIndex((m, i) => totals.get(m)?.campaigns || load.places.some((p) => p.months[i]));
  const months = load.months.slice(0, Math.max(6, busy + 1));
  const cell = (p) => (n, i) => {
    if (!n) return el('td', {}, el('span', { class: 'sr', text: '0' }));
    const level = Math.min(4, Math.max(1, Math.ceil((n / (p.crowdedFrom || 5)) * 4)));
    const by = p.organisationsByMonth?.[i];
    const b = el('button', { type: 'button', class: `heat l${level}`, text: num(n), 'aria-expanded': 'false', 'aria-label': `${p.place}, ${month(months[i])}: ${count(n, 'campaign')}. Show them`, onclick: () => open(p, months[i], n, b) });
    return el('td', {}, tip(b, `${p.place}, ${month(months[i])}`, `${count(n, 'campaign')}${by ? ` by ${count(by, 'organisation')}` : ''}`, p.crowdedFrom && n >= p.crowdedFrom && `Crowded: this country says from ${p.crowdedFrom}`));
  };
  return el('div', { class: 'grid-box', tabindex: '0', role: 'region', 'aria-label': 'Campaigns by district and month' }, el('table', { class: 'grid' },
    el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, el('span', { class: 'sr', text: 'Place' })), months.map((m, i) => el('th', { scope: 'col' }, short(m), (i === 0 || m.endsWith('-01')) && el('span', { class: 'year', text: m.slice(0, 4) }))), el('th', { scope: 'col', text: 'Open overlaps' }))),
    el('tbody', {},
      el('tr', { class: 'all' }, el('th', { scope: 'row', text: 'Whole calendar' }), months.map((m) => { const t = totals.get(m); const n = t?.campaigns ?? 0; return el('td', {}, el('span', { class: 'col-n', text: n ? num(n) : '' }), el('i', { style: `height:${(n / most) * 56}px` })); }), el('td')),
      load.places.map((p) => el('tr', {}, el('th', { scope: 'row', text: p.place }), p.months.slice(0, months.length).map(cell(p)), el('td', { class: p.openOverlaps ? 'some' : 'dim', text: num(p.openOverlaps) }))))));
}

// ---- Bars, columns and one divided bar
export function bars(title, items, { name = (x) => first(x.name), colour = () => null, most = 5, of = null, open = null } = {}) {
  const top = of ?? Math.max(1, ...items.map((x) => x.count));
  const line = (x) => el('li', {}, open ? el('button', { type: 'button', class: 'name', text: name(x), onclick: () => open(x) }) : el('span', { text: name(x) }),
    el('span', { class: 'track', 'aria-hidden': 'true' }, x.count > 0 && el('i', { style: `width:${(x.count / top) * 100}%${colour(x) ? `;background:${colour(x)}` : ''}` })), el('b', { text: of ? `${num(x.count)} of ${num(of)}` : num(x.count) }));
  return el('div', { class: 'bars' }, title && el('h3', { text: title }), items.length ? el('ul', {}, items.slice(0, most).map(line)) : el('p', { class: 'none', text: 'Nothing yet.' }));
}
// One bar in parts, for things that add up to a whole. The words and numbers stand under it.
export function parts(items) {
  const all = items.reduce((n, x) => n + x.count, 0);
  if (!all) return el('p', { class: 'none', text: 'Nothing yet.' });
  return el('div', { class: 'parts' }, el('div', { class: 'whole', 'aria-hidden': 'true' }, items.filter((x) => x.count).map((x) => tip(el('i', { style: `flex:${x.count};background:${x.colour}` }), x.name, `${num(x.count)} of ${num(all)}`))),
    el('ul', {}, items.map((x) => el('li', {}, el('i', { style: `background:${x.colour}`, 'aria-hidden': 'true' }), el('span', { text: x.name }), el('b', { text: num(x.count) })))));
}
// Columns over time. With two sets they stand side by side.
export function columns(items, sets, { label = (x) => date(x.day, false), full = label } = {}) {
  const top = Math.max(1, ...items.flatMap((x) => sets.map((s) => x[s.key] ?? 0)));
  const say = (x) => sets.map((s) => `${s.name}: ${known(x[s.key]) ? num(x[s.key]) : UNKNOWN}`);
  return el('figure', { class: 'columns-box' },
    el('div', { class: 'key' }, sets.flatMap((s) => [el('i', { style: `background:${s.colour}` }), s.name]), el('span', { class: 'peak', 'aria-hidden': 'true', text: `Highest: ${num(top)}` })),
    el('div', { class: 'columns', 'aria-hidden': 'true' }, items.map((x) => tip(el('span', { class: 'col' }, sets.map((s) => el('i', { style: `height:${((x[s.key] ?? 0) / top) * 100}%;background:${s.colour}` }))), full(x), ...say(x)))),
    el('div', { class: 'ends', 'aria-hidden': 'true' }, el('span', { text: label(items[0]) }), items.length > 1 && el('span', { text: label(items.at(-1)) })),
    el('div', { class: 'sr' }, el('table', {}, el('tbody', {}, items.map((x) => el('tr', {}, el('th', { scope: 'row', text: full(x) }), el('td', { text: say(x).join(', ') })))))));
}
