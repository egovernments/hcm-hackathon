// The cards under an answer: campaigns, overlaps, checked dates, free days and changes.
// Scores, strengths and reasons are the calendar's own. Nothing here works out a score.
import { el } from './dom.js';
import { badge, bar, iso, mark, num, rail, scale } from './time.js';

// Day, short month, year, in this order in every language here. Portuguese would give "5/03" by itself.
const month = (t, d) => new Date(`${d}T00:00:00Z`).toLocaleDateString(t.dates, { month: 'short', timeZone: 'UTC' });
const show = (t, d, year) => `${Number(d.slice(8))} ${month(t, d)}${year ? ` ${d.slice(0, 4)}` : ''}`;
// "5 to 9 Mar 2027", "28 Mar to 1 Apr 2027", "20 Dec 2026 to 4 Jan 2027"
export const span = (t, a, b) => (a === b ? show(t, a, true) : `${a.slice(0, 7) === b.slice(0, 7) ? Number(a.slice(8)) : show(t, a, a.slice(0, 4) !== b.slice(0, 4))}${t.to}${show(t, b, true)}`);
const ends = (t, z) => el('div', { class: 'ends', 'aria-hidden': 'true' }, el('span', { text: show(t, iso(z.a), true) }), el('span', { text: show(t, iso(z.b - 1), true) }));
const card = (title, right, ...rest) => el('section', { class: 'view', 'aria-label': [title, right].filter(Boolean).join(', ') }, el('div', { class: 'top' }, el('b', { text: title }), right && el('span', { text: right })), rest);
const place = (t, v) => (v.title === 'Everywhere' ? t.everywhere : v.title);

// The first few, then the others in the same place, a page at a time, when asked for.
function some(t, items, make, most = 3, step = 20) {
  const out = items.slice(0, most).map(make);
  const left = items.slice(most);
  if (left.length) {
    const b = el('button', { class: 'more', type: 'button', text: t.more(left.length), onclick: () => { const next = some(t, left, make, step); b.replaceWith(...next); next[0].tabIndex = -1; next[0].focus(); } });
    out.push(b);
  }
  return out;
}
const where = (t, r) => (r.districts.length > 3 ? t.andMore(r.districts.slice(0, 3).join(', '), r.districts.length - 3) : r.districts.join(', '));
// With the calendar around it, a campaign's name opens its details there.
const name = (t, c, open) => (open && c.pageId ? el('button', { class: 'n link', type: 'button', text: c.name, onclick: () => open(c.pageId) }) : el('span', { class: 'n', text: c.name }));
// How settled the dates are is said only when the calendar says it.
const stage = (c) => (c.status === 'upcoming' ? c.stage ?? 'upcoming' : c.status);
const TAGS = { running: 'ongoing', upcoming: 'plain', planned: 'planned', confirmed: 'confirmed', finished: 'completed' };
const SOURCES = { hcm: 'hcm', dhis2: 'dhis2', commcare: 'commcare', reveal: 'reveal' };
const tags = (t, c) => el('div', { class: 'tags' }, TAGS[stage(c)] && el('span', { class: `tag ${TAGS[stage(c)]}`, text: t.stage[stage(c)] }), c.source && el('span', { class: `tag ${SOURCES[c.source.toLowerCase()] ?? 'plain'}`, text: t.source(c.source) }));
const campaign = (t, open) => (r) => el('div', { class: 'item who' }, badge(r), el('div', {}, name(t, r, open), el('div', { class: 'm', text: span(t, r.start, r.end) }), el('div', { class: 'm', text: [where(t, r), r.organisation].filter(Boolean).join('. ') }), tags(t, r)));

const score = (t, k) => (Number.isFinite(k.score) ? el('b', { class: 'score', text: t.match(k.score, k.strength) }) : null);
const reason = (t, k) => (k.reason ? el('details', { class: 'why' }, el('summary', { text: t.whyScore }), el('p', { class: 'm', lang: 'en', text: k.reason }), k.easierToMove && el('p', { class: 'm', text: t.easier(k.easierToMove) })) : null);
const lane = (t, z, c, open, shared) => el('div', { class: 'lane' }, badge(c, 16), name(t, c, open), el('span', { class: 'm', text: span(t, c.start, c.end) }), rail(bar(z, c), shared && mark(z, shared.start, shared.end, 'shared')));

function pair(t, k, open) {
  const [a, b] = [...k.campaigns].sort((x, y) => x.start.localeCompare(y.start));
  const z = scale([a.start, a.end, b.start, b.end]);
  const apart = k.gapDays > 0 || !k.start;
  const days = apart ? t.apart(k.gapDays) : `${t.together(num(k.end) - num(k.start) + 1)}, ${span(t, k.start, k.end)}`;
  const at = where(t, { districts: [...new Set((k.districts ?? []).map((d) => d.district ?? d.name ?? d))] });
  return el('div', { class: 'item' }, el('div', { class: 'head' }, score(t, k), k.state && el('span', { class: 'm', text: t.state[k.state] })), el('div', { text: days }), at && el('div', { class: 'm', text: at }),
    el('div', { class: 'both' }, lane(t, z, a, open, !apart && k), lane(t, z, b, open, !apart && k)), reason(t, k));
}

const line = (left, right) => el('div', { class: 'line2' }, el('span', { class: 'n', text: left }), el('span', { class: 'm', text: right }));
const fold = (title, ...inside) => el('details', { class: 'fold' }, el('summary', { text: title }), inside);
const monthName = (t, m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(t.dates, { month: 'long', year: 'numeric', timeZone: 'UTC' });
const weekday = (t, d) => new Date(`${d}T00:00:00Z`).toLocaleDateString(t.dates, { weekday: 'short', timeZone: 'UTC' });
const everyCampaign = (t, v, about) => v.rows.length > 0 && fold(t.all(v.total), some(t, v.rows, campaign(t, about.open), 5));

// What begins, ends or happens, day by day.
function agenda(t, v, about) {
  const by = new Map(v.rows.map((r) => [r.id, r]));
  const what = (x) => (x.step ? `${x.what}${x.until && x.until !== x.day ? t.untilDay(show(t, x.until)) : ''}` : x.what === 'begins' ? t.begins : t.lastDay);
  const event = (x) => { const c = by.get(x.id); return el('div', { class: 'event' }, c ? badge(c, 14) : el('span'), el('div', {}, name(t, { ...c, name: x.name }, about.open), el('div', { class: 'm', text: what(x) }))); };
  return card(place(t, v), t.campaigns(v.total), some(t, [...Map.groupBy(v.agenda, (x) => x.day)], ([day, list]) => el('div', { class: 'item day' }, el('div', { class: 'date' }, el('b', { text: show(t, day) }), el('span', { class: 'm', text: weekday(t, day) })), el('div', {}, list.map(event))), 4), everyCampaign(t, v, about));
}
function organisations(t, v, about) {
  return card(place(t, v), t.organisations(v.organisations.length), some(t, v.organisations, (o) => el('div', { class: 'item' }, line(o.name, t.campaigns(o.campaigns)), el('div', { class: 'm', text: o.types.join(', ') }),
    o.next && el('div', { class: 'm', text: t.nextIs(o.next.name, show(t, o.next.start)) }), o.overlapsWaiting > 0 && el('div', { class: 'wants', text: t.waiting(o.overlapsWaiting) })), 4), everyCampaign(t, v, about));
}
function freePlaces(t, v, about) {
  const { free, taken } = v.places;
  return card(place(t, v), t.freeOf(free.length, free.length + taken.length), free.length > 0 && el('div', { class: 'item' }, el('ul', { class: 'spots' }, free.slice(0, 24).map((d) => el('li', { text: d }))), free.length > 24 && el('div', { class: 'm', text: t.andOthers(free.length - 24) })),
    taken.length > 0 && fold(t.takenPlaces(taken.length), some(t, taken, (d) => el('div', { class: 'item' }, line(d.district, t.campaigns(d.campaigns))), 8)), everyCampaign(t, v, about));
}
const past = (t, v) => card(place(t, v), t.overOnes(v.past.length), some(t, v.past, (f) => el('div', { class: 'item' }, el('div', { class: 'n', text: f.names.join(t.and) }), el('div', { text: t.ended[f.end] }), f.over && el('div', { class: 'm', text: show(t, f.over, true) })), 4));
// One campaign: what happens inside it, and its tags.
const inside = (t, r) => [r.steps?.length > 0 && el('div', { class: 'item' }, el('b', { class: 'n', text: t.inside }), some(t, r.steps, (s) => el('div', { class: 'step' }, el('span', { class: 'm', text: span(t, s.start, s.end) }), el('span', { text: s.what })), 6)),
  r.tags?.length > 0 && el('div', { class: 'item m', text: `${t.tagsAre} ${r.tags.slice(0, 12).join(', ')}` })];

const VIEWS = {
  campaigns(t, v, about) {
    const { open } = about;
    if (v.places) return freePlaces(t, v, about);
    if (v.past) return v.past.length ? past(t, v) : null;
    if (v.organisations?.length) return organisations(t, v, about);
    if (v.agenda?.length) return agenda(t, v, about);
    if (!v.rows.length) return null;
    // One campaign asked for by name: its name stands on the row, so the top says its type.
    const alone = v.rows.length === 1 && v.title === v.rows[0].name;
    return card(alone ? v.rows[0].type : place(t, v), alone ? null : v.filter ? t.campaigns(v.total) : v.rows[0].type, some(t, v.rows, campaign(t, open)), v.rows.length === 1 && inside(t, v.rows[0]));
  },
  clashes(t, v, { open }) {
    if (!v.clashes.length) return null;
    const closed = v.clashes.filter((k) => k.state === 'closed');
    const live = v.clashes.filter((k) => k.state !== 'closed');
    return card(place(t, v), t.clashes(v.total), some(t, live, (k) => pair(t, k, open)),
      closed.length > 0 && el('details', { class: 'fold' }, el('summary', { text: t.closed(closed.length) }), closed.map((k) => pair(t, k, open))));
  },
  // "Can I run this campaign here on these days?"
  plan(t, v, { open }) {
    const asked = v.asked ?? { place: v.title, type: null, from: v.plan.start, to: v.plan.end };
    const own = v.checkedBy === 'calendar';
    const meets = v.overlaps ?? v.rows ?? [];
    const also = v.overlaps ? v.alsoHere ?? [] : [];
    const near = (d, k) => iso(num(d) + k);
    const z = scale([near(asked.from, -10), near(asked.to, 10)]);
    const one = (o) => {
      const shared = o.sharedDays > 0 ? t.together(o.sharedDays) : o.gapDays > 0 ? t.apart(o.gapDays) : null;
      return el('div', { class: 'item who' }, badge(o), el('div', {}, name(t, o, open), score(t, o), shared && el('div', { text: shared }), el('div', { class: 'm', text: [span(t, o.start, o.end), o.organisation].filter(Boolean).join('. ') }),
        rail(bar(z, o), mark(z, asked.from, asked.to, 'yours')), reason(t, o)));
    };
    // The rounds that would wait, before and after. Grey is the plan, colour is where the round would go.
    const waits = (m) => {
      const days = scale([...m.moved.flatMap((r) => [r.planned, r.plannedEnd, r.start, r.end]), asked.from, asked.to]);
      return el('div', { class: 'item' }, el('b', { class: 'n', text: t.ifWaits(m.moved.length) }), el('div', { class: 'm', text: m.name }),
        m.moved.map((r) => el('div', { class: 'later' }, el('div', { class: 'line2' }, el('span', { class: 'n', text: t.round(r.round) }), el('span', { class: 'm', text: t.daysLater(r.late) })),
          el('div', { class: 'm', text: t.fromTo(show(t, r.planned), show(t, r.start, true)) }), rail(mark(days, r.planned, r.plannedEnd, 'bar busy'), bar(days, { ...r, type: m.type }), mark(days, asked.from, asked.to, 'yours')))),
        m.apart && el('div', { class: 'm', text: t.roundsApart(m.apart) }));
    };
    const free = (label, x) => el('div', { class: x ? 'free' : 'free none' }, el('span', { class: 'm', text: label }), el('b', { text: x ? span(t, x.start, x.end) : t.noneNear }));
    return el('section', { class: 'view', 'aria-label': t.planTitle },
      el('div', { class: 'verdict' }, el('b', { class: v.free ? 'ok' : 'hit', text: v.moves?.length ? t.onRound(v.moves[0].hit) : v.free ? t.noOverlap : t.overlapsWith(meets.length) }), el('div', { class: 'm', text: [asked.type, asked.place, span(t, asked.from, asked.to)].filter(Boolean).join(', ') })),
      !own && el('div', { class: 'item m', text: asked.type ? t.daysOnly : t.sayType }),
      v.maybeSame?.length > 0 && el('div', { class: 'item' }, el('div', { class: 'n', text: t.maybeSame }), el('div', { class: 'm', text: v.maybeSame.slice(0, 3).join(', ') })),
      (v.moves ?? []).map(waits),
      some(t, meets, one),
      meets.length > 0 && el('div', { class: 'item m keyed' }, el('span', { class: 'dash', 'aria-hidden': 'true' }), t.yourDays),
      !v.free && (v.before || v.after || own) && el('div', { class: 'item' }, el('b', { class: 'n', text: t.nearest }), el('div', { class: 'two' }, free(t.before, v.before), free(t.after, v.after))),
      v.crowded?.length > 0 && el('div', { class: 'item' }, v.crowded.slice(0, 2).map((b) => el('div', { text: t.crowded(b.place, monthName(t, b.month), b.campaigns) }))),
      also.length > 0 && el('details', { class: 'fold' }, el('summary', { text: t.alsoHere(also.length) }), some(t, also, campaign(t, open), 10)),
      el('div', { class: 'item m', text: t.notApproval }));
  },
  free(t, v) {
    if (!v.windows.length) return null;
    const z = scale([v.from, v.to]);
    return card(place(t, v), t.stretches(v.total), el('div', { class: 'item' }, rail(v.busy.map((b) => mark(z, b.start, b.end, 'bar busy')), v.windows.map((w) => mark(z, w.start, w.end, 'bar spare'))), el('div', { class: 'm', text: t.key })), v.checkedBy === 'dates' && el('div', { class: 'item m', text: t.sayType }),
      some(t, v.windows, (w) => el('div', { class: 'item line2' }, el('span', { class: 'n', text: span(t, w.start, w.end) }), el('span', { class: 'm', text: t.days(w.days) }))), ends(t, z));
  },
  changes(t, v) {
    if (!v.items.length) return null;
    const what = (x) => (x.what === 'moved' ? t.moved(span(t, x.before.start, x.before.end), span(t, x.after.start, x.after.end)) : { added: t.added, removed: t.gone, cancelled: t.cancelled, 'districts changed': t.areas, 'steps changed': t.stepsChanged }[x.what] ?? t.details);
    return card(place(t, v), t.changes(v.total), some(t, v.items, (x) => el('div', { class: 'item' }, el('span', { class: 'n', text: x.name }), el('div', { class: 'm', text: `${what(x)}. ${t.seen(show(t, x.on), t.who[x.by])}` })), 5));
  },
};
export const draw = (t, v, about = {}) => VIEWS[v.kind]?.(t, v, about) ?? null;

// The month a card is about, so that the page can go there when asked. A campaign that began before the asked days counts from their first day.
export function monthOf(t, v) {
  const list = v.kind === 'clashes' ? v.clashes.filter((k) => k.state !== 'closed').flatMap((k) => (k.start ? [k.start] : k.campaigns.map((c) => c.start))) : v.kind === 'plan' ? [(v.asked ?? { from: v.plan.start }).from] : v.kind === 'campaigns' ? v.rows.filter((r) => r.status !== 'finished').map((r) => r.start) : v.kind === 'free' ? v.windows.map((w) => w.start) : [];
  const first = list.filter(Boolean).sort()[0]; const from = v.filter?.from;
  const day = first && from && first < from ? from : first;
  return day ? { day, text: new Date(`${day}T00:00:00Z`).toLocaleDateString(t.dates, { month: 'long', year: 'numeric', timeZone: 'UTC' }) } : null;
}

// What was checked for an answer, one line for each thing a person may want to correct or trust.
const counted = (list) => Object.entries(Object.groupBy(list, (s) => s)).map(([source, all]) => [source, all.length]).sort((a, b) => b[1] - a[1]);
export function checked(t, v) {
  const f = v.filter;
  const rows = v.rows ?? v.overlaps;
  const all = [...new Map((rows ?? v.clashes?.flatMap((k) => k.campaigns) ?? []).map((c) => [c.id, c])).values()];
  const whole = rows ? v.kind !== 'campaigns' || rows.length === v.total : v.clashes?.length === v.total;
  const sources = whole && all.length ? counted(all.map((c) => c.source)).map(([source, x]) => `${source} ${x}`).join(', ') : '';
  const type = v.kind === 'plan' ? v.asked?.type : f?.type;
  const dates = v.kind === 'plan' ? span(t, v.plan.start, v.plan.end) : !f ? null : f.from && f.to ? span(t, f.from, f.to) : f.from ? t.from(show(t, f.from, true)) : f.to ? t.until(show(t, f.to, true)) : t.status[f.when] ?? t.allDates;
  const total = { clashes: () => `${t.clashes(v.total)}${whole && all.length ? `, ${t.campaigns(all.length)}` : ''}`, plan: () => t.clashes((v.overlaps ?? v.rows).length), free: () => t.stretches(v.total), changes: () => t.changes(v.total), campaigns: () => t.campaigns(v.total) }[v.kind]();
  return [[t.lookedFor, f ? t.rule[v.kind] : v.title], f && [t.placeIs, f.place ?? t.everywhere], f && v.kind !== 'free' && [t.kindIs, type ?? t.allKinds], dates && [t.datesAre, dates],
    v.kind === 'plan' && v.checkedBy && [t.checkedBy, t.checker[v.checkedBy]], f?.organisation && [t.runBy, f.organisation], [t.found, `${total}${sources ? ` (${sources})` : ''}`]].filter(Boolean);
}
export const readAt = (t, at) => new Date(at).toLocaleString(t.dates, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
