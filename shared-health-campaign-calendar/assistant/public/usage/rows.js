// The lists behind the figures: every overlap, campaign, organisation and country. A row opens in its place to all that is known about it.
import { badge, bar, mark, rail, scale } from '/assistant/parts/time.js';
import { urgency } from './charts.js';
import { count, date, el, first, known, num, span, who } from './words.js';

export const STATE = { open: 'No decision yet', proposed: 'One side offered to combine', agreed: 'Both agreed to combine', confirmed: 'Dates must move', closed: 'Closed' };
const STAGE = { planned: 'Planned', confirmed: 'Confirmed', upcoming: 'Planned', ongoing: 'Running', running: 'Running', completed: 'Finished', finished: 'Finished' };
export const match = (r) => (known(r.score) ? `${r.score}%${r.strength ? ` ${r.strength}` : ''} match` : 'Match not known');
export const together = (r) => (r.sharedDays > 0 ? `${count(r.sharedDays, 'day')} together` : r.gapDays > 0 ? `Starts ${count(r.gapDays, 'day')} after the other ends` : 'Shared days not known');
export const begins = (k) => (!known(k) ? 'Start not known' : k < 0 ? 'Has begun' : k === 0 ? 'Begins today' : `Begins in ${count(k, 'day')}`);
export const facts = (lines) => el('dl', { class: 'facts' }, lines.filter(Boolean).map(([name, v]) => el('div', {}, el('dt', { text: name }), el('dd', { class: known(v) ? null : 'dim', text: typeof v === 'string' ? v : num(v) }))));
const sub = (text) => el('span', { class: 'sub', text });

// Both campaigns as bars on one line of time. The outline marks the days they share.
export function pair(r, link) {
  const z = scale([r.a.start, r.a.end, r.b.start, r.b.end]);
  const lane = (c) => el('div', { class: 'lane' }, badge(c, 16), el('div', {}, link && c.id ? el('button', { type: 'button', class: 'name', text: c.name, onclick: () => link(c.id) }) : el('b', { text: c.name }), sub(`${who(c.organisation)}. ${span(c.start, c.end)}`), rail(bar(z, c), r.start && mark(z, r.start, r.end, 'shared'))));
  return el('div', { class: 'pair' }, lane(r.a), lane(r.b));
}

// The calendar gives points for place, dates and type. Together they are the score.
function points(parts, weights) {
  if (!parts) return null;
  return el('div', {}, el('h4', { text: 'How the match adds up' }), el('ul', { class: 'points' }, [['Same place', 'place'], ['Dates', 'dates'], ['Same type', 'type']].map(([name, k]) => el('li', {}, el('span', { text: name }), el('b', { text: known(parts[k]) ? `${num(Math.round(parts[k]))}${weights?.[k] ? ` of ${weights[k]}` : ''}` : 'not counted' }), weights?.[k] && known(parts[k]) && el('span', { class: 'track', 'aria-hidden': 'true' }, el('i', { style: `width:${Math.min(100, (parts[k] / weights[k]) * 100)}%` }))))));
}
const story = (steps) => steps.length > 0 && el('div', {}, el('h4', { text: 'What happened' }), el('ol', { class: 'story' }, steps.map((s) => el('li', {}, sub(date(s.day)), el('span', { text: first(s.what) })))));

function overlapDetail(o, { go, weights }) {
  return [o.a && o.b ? pair(o, (id) => go({ view: 'campaigns', open: id })) : el('p', { class: 'sub', text: 'One or both campaigns are no longer in the calendar.' }),
    el('div', { class: 'grid' }, facts([o.start ? ['Shared days', `${span(o.start, o.end)} (${count(o.sharedDays, 'day')})`] : ['Shared days', o.sharedDays === 0 ? `None. ${together(o)}` : null], ['Places', o.places.length ? `${o.places.slice(0, 4).join('; ')}${o.places.length > 4 ? ` and ${o.places.length - 4} more` : ''}` : null], ['Begins', o.begins && date(o.begins)], o.easierToMove && ['Easier to move', o.easierToMove],
      o.a && o.changedIn?.[0] && ['Dates are changed in', o.changedIn[0] === o.changedIn[1] ? first(o.changedIn[0]) : `${first(o.changedIn[0])} (first), ${o.changedIn[1]} (second)`], known(o.decidedInDays) && ['Decided after', count(o.decidedInDays, 'day')], o.state === 'closed' && ['Closed because', o.how && first(o.how)]]), points(o.parts, weights(o)), story(o.steps))];
}
function campaignDetail(c, { go, records }) {
  const its = records.overlaps.filter((o) => c.overlaps.includes(o.id));
  return [el('div', { class: 'grid' }, facts([['Organisation', c.organisation && who(c.organisation)], ['Source', c.source], ['Country', c.countryKey === 'none' ? null : c.country], ['Days', c.days], ['Added', c.added && date(c.added)], ['Last change', c.lastChange && date(c.lastChange)], c.tags.length > 0 && ['Tags', c.tags.join(', ')]]),
    el('div', {}, el('h4', { text: c.placeCount === 1 ? 'Place' : `Places (${num(c.placeCount)})` }), el('p', { text: c.places.length ? `${c.places.join('; ')}${c.placeCount > c.places.length ? ` and ${c.placeCount - c.places.length} more` : ''}` : 'No district is given.' })),
    el('div', {}, el('h4', { text: `Overlaps (${its.length})` }), its.length ? el('ul', { class: 'links' }, its.map((o) => el('li', {}, el('button', { type: 'button', class: 'name', text: o.names[o.a?.id === c.id ? 1 : 0], onclick: () => go({ view: 'overlaps', open: o.id }) }), sub(`${together(o)}. ${STATE[o.state] ?? first(o.state)}`)))) : el('p', { class: 'sub', text: 'None.' }))),
  c.organisation && el('button', { type: 'button', class: 'link', text: `All campaigns of ${who(c.organisation)}`, onclick: () => go({ view: 'campaigns', open: null, organisation: c.organisation }) })];
}
const tallies = (title, items) => items.length > 0 && el('div', {}, el('h4', { text: title }), el('p', { text: items.map((x) => `${x.name} (${num(x.count)})`).join(', ') }));
function organisationDetail(o, { go }) {
  const show = (view, text) => el('button', { type: 'button', class: 'link', text, onclick: () => go({ view, open: null, organisation: o.name }) });
  return [el('div', { class: 'grid' }, facts([['Campaigns', o.campaigns], ['Overlaps without a decision', o.openOverlaps], ['Overlaps settled', o.settledOverlaps], ['Next campaign starts', o.next && date(o.next)], ['Last change', o.lastChange && date(o.lastChange)], ['Changes in this period', o.changes]]), el('div', { class: 'stack' }, tallies('Types', o.types), tallies('Sources', o.sources), o.countries.length > 0 && el('div', {}, el('h4', { text: 'Countries' }), el('p', { text: o.countries.join(', ') })))),
    el('div', { class: 'buttons' }, show('campaigns', 'Show its campaigns'), show('overlaps', 'Show its overlaps'))];
}
function countryDetail(c, { go }) {
  const r = c.rules; const w = c.reach;
  return [el('div', { class: 'grid' }, facts([['Running today', c.running], ['Organisations', c.organisations], ['Campaigns from outside HCM', c.outsideHcm], ['Strong overlaps', c.strongOverlaps], ['Overlaps settled', c.settledOverlaps]]),
    w && facts([['Calendar files downloaded', w.calendarFiles], ['Times a followed calendar was fetched', w.calendarFeed], ['Followed by email', w.subscribed], ['Emails sent', w.emailsSent], ['Signed in', w.signedIn]]),
    r && el('div', {}, el('h4', { text: r.own ? 'Its own rules' : 'Rules, the same for all' }), facts([['Counts as an overlap from', `${r.flagFrom}%`], ['Strong from', `${r.strongFrom}%`], ['At most this far apart', count(r.daysApart, 'day')], ['Places compared by', first(r.comparedBy)], ['A place is busy from', count(r.busyFrom, 'campaign')]]))),
  el('div', { class: 'buttons' }, el('button', { type: 'button', class: 'link', text: 'Show its campaigns', onclick: () => go({ view: 'campaigns', open: null, country: c.key }) }), el('button', { type: 'button', class: 'link', text: 'Show its overlaps', onclick: () => go({ view: 'overlaps', open: null, country: c.key }) }))];
}

const LISTS = {
  overlaps: { id: (o) => o.id, title: 'Overlaps', none: 'No overlap fits.', detail: overlapDetail, order: (a, b) => (a.state === 'closed') - (b.state === 'closed') || (a.beginsInDays ?? 1e6) - (b.beginsInDays ?? 1e6),
    row: (o) => [el('span', { class: 'two-badges' }, [o.a, o.b].map((c) => c && badge(c, 16))), el('span', { class: 'main' }, el('b', { text: o.names[0] }), el('b', { text: o.names[1] }), sub(o.places.length ? `${o.places[0]}${o.places.length > 1 ? ` and ${count(o.places.length - 1, 'more place')}` : ''}` : 'Place not known')), el('span', { class: 'cell' }, el('span', {}, o.state !== 'closed' && ['now', 'soon'].includes(o.when) && urgency(o.when), o.state === 'closed' ? STATE.closed : begins(o.beginsInDays)), sub(o.state === 'closed' ? (o.how ? first(o.how) : 'Reason not known') : together(o))), el('span', { class: 'cell' }, el('b', { class: o.state === 'closed' ? 'sub' : o.strength === 'strong' ? 'hit' : null, text: match(o) }), o.state !== 'closed' && sub(STATE[o.state] ?? first(o.state)))],
    csv: [['Campaign', (o) => o.names[0]], ['Overlaps with', (o) => o.names[1]], ['Organisation', (o) => o.a && who(o.a.organisation)], ['Other organisation', (o) => o.b && who(o.b.organisation)], ['Places', (o) => o.places.join('; ')], ['Match %', (o) => o.score], ['State', (o) => STATE[o.state] ?? o.state], ['First shared day', (o) => o.start], ['Last shared day', (o) => o.end], ['Shared days', (o) => o.sharedDays], ['Days apart', (o) => o.gapDays], ['Begins', (o) => o.begins], ['Found', (o) => o.found], ['Closed', (o) => o.over], ['Closed because', (o) => o.how], ['Easier to move', (o) => o.easierToMove]] },
  campaigns: { id: (c) => c.id, title: 'Campaigns', none: 'No campaign fits.', detail: campaignDetail, order: (a, b) => (a.stage === 'completed') - (b.stage === 'completed') || a.start.localeCompare(b.start),
    row: (c) => [badge(c, 16), el('span', { class: 'main' }, el('b', { text: c.name }), sub(`${who(c.organisation)}. ${c.source}`)), el('span', { class: 'cell' }, el('span', { text: span(c.start, c.end) }), el('span', { class: `stage ${STAGE[c.stage] ? c.stage : 'unknown'}`, text: STAGE[c.stage] ?? 'Stage not given' })), el('span', { class: 'cell' }, el('span', { text: c.places[0] ? `${c.places[0]}${c.placeCount > 1 ? ` and ${c.placeCount - 1} more` : ''}` : 'No district' }), sub(`${c.openOverlaps ? count(c.openOverlaps, 'open overlap') : 'No open overlap'}`))],
    csv: [['Campaign', (c) => c.name], ['Type', (c) => c.type], ['Organisation', (c) => who(c.organisation)], ['Source', (c) => c.source], ['Country', (c) => c.country], ['Places', (c) => c.places.join('; ')], ['Start', (c) => c.start], ['End', (c) => c.end], ['Stage', (c) => STAGE[c.stage] ?? c.stage], ['Open overlaps', (c) => c.openOverlaps], ['Added', (c) => c.added], ['Last change', (c) => c.lastChange]] },
  organisations: { id: (o) => o.name, title: 'Organisations', none: 'No organisation fits.', detail: organisationDetail,
    row: (o) => [el('span', { class: 'main' }, el('b', { text: who(o.name) }), sub(o.lastChange ? `Last change ${date(o.lastChange)}` : 'Last change not known')), el('span', { class: 'cell' }, el('span', { text: count(o.campaigns, 'campaign') }), sub(o.next ? `Next starts ${date(o.next)}` : 'Nothing planned')), el('span', { class: 'cell' }, el('span', { class: o.openOverlaps ? 'some' : 'dim', text: o.openOverlaps ? count(o.openOverlaps, 'open overlap') : 'No open overlap' }))],
    csv: [['Organisation', (o) => who(o.name)], ['Campaigns', (o) => o.campaigns], ['Open overlaps', (o) => o.openOverlaps], ['Settled overlaps', (o) => o.settledOverlaps], ['Next start', (o) => o.next], ['Last change', (o) => o.lastChange]] },
  countries: { id: (c) => c.key, title: 'Countries', none: 'No country fits.', detail: countryDetail,
    row: (c) => [el('span', { class: 'main' }, el('b', { text: c.name })), el('span', { class: 'cell', text: count(c.campaigns, 'campaign') }), el('span', { class: 'cell' }, el('span', { class: c.openOverlaps ? 'some' : 'dim', text: c.openOverlaps ? count(c.openOverlaps, 'open overlap') : 'No open overlap' }))] },
};

// A cell that begins like a formula would run in a spreadsheet, so it gets a mark in front.
const cell = (v) => { const t = known(v) ? String(v) : ''; return `"${(typeof v === 'string' && /^[=+\-@\t\r]/.test(t) ? `'${t}` : t).replaceAll('"', '""')}"`; };
function save(kind, items) {
  const { csv } = LISTS[kind];
  const text = `\ufeff${[csv.map(([name]) => cell(name)), ...items.map((x) => csv.map(([, get]) => cell(get(x))))].map((r) => r.join(',')).join('\r\n')}`;
  const a = el('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/csv' })), download: `calendar ${kind}.csv` });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function listOf(kind, items, ctx) {
  const k = LISTS[kind];
  const sorted = k.order ? [...items].sort(k.order) : items;
  const make = (x) => {
    const id = k.id(x); const body = el('div', { class: 'detail' });
    const d = el('details', { class: `row ${kind}`, 'data-id': id }, el('summary', {}, k.row(x)), body);
    const fill = () => { if (!body.childElementCount) body.append(...[k.detail(x, ctx)].flat().filter(Boolean)); };
    if (ctx.open === id) { d.open = true; fill(); }
    d.addEventListener('toggle', () => { if (d.open) fill(); ctx.opened(kind, id, d.open); });
    return el('li', {}, d);
  };
  // A row that the address asks for is always on the page.
  const at = sorted.findIndex((x) => k.id(x) === ctx.open);
  const list = el('ul', { class: 'rows' }); let shown = 0;
  const more = el('button', { type: 'button', class: 'link' });
  const grow = (to) => { list.append(...sorted.slice(shown, to).map(make)); shown = Math.min(to, sorted.length); more.hidden = shown >= sorted.length; more.textContent = sorted.length - shown > 50 ? `Show 50 more of ${num(sorted.length - shown)}` : `Show the other ${num(sorted.length - shown)}`; };
  grow(Math.max(10, at + 1)); if (sorted.length - shown <= 3) grow(sorted.length);
  more.addEventListener('click', () => { const from = shown; grow(shown + 50); list.children[from].querySelector('summary').focus(); });
  return [el('div', { class: 'list-top' }, el('h2', { id: `${kind}-title`, text: `${k.title} (${num(sorted.length)})` }), k.csv && sorted.length > 0 && el('button', { type: 'button', class: 'ghost', text: 'Download', 'aria-label': `Download these ${k.title.toLowerCase()} for a spreadsheet`, onclick: () => save(kind, sorted) })), sorted.length ? [list, more] : el('p', { class: 'none', text: k.none })];
}
