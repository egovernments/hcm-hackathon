// The usage page. Numbers come from GET v1/overview, single campaigns and overlaps from GET v1/records. What is chosen stays in the
// address, so a view can be shared.
import { diseaseOf, GROUPS } from '../parts/disease.js';
import { drawn } from '../parts/dom.js';
import { createImpact } from './impact.js';
import { glance, headline, names, PARTS } from './parts.js';
import { listOf, STATE } from './rows.js';
import { count, date, el, first, hideNames, num, plain, span, time, who } from './words.js';

const $ = (id) => document.getElementById(id);
const main = $('main'); const nav = $('nav'); const side = $('side'); const askButton = $('ask'); const period = $('period');
const find = $('find'); const panel = $('filters'); const filterButton = $('filter-button'); const chips = $('chosen');
// Each view is a list of rows. A row is one part, or two parts side by side with the wider one first. "list:" is a list of records.
const VIEWS = {
  today: ['Today', [['decide', 'teams'], ['impact', 'worth']]],
  overlaps: ['Overlaps', [['waiting', 'overlaps'], 'list:overlaps', 'trend']],
  places: ['Places and time', ['places', 'list:countries']],
  campaigns: ['Campaigns', ['content', 'list:campaigns', ['recent', 'health']]],
  partners: ['Partners', ['partners', 'list:organisations']],
  use: ['Use', ['website', 'visits', 'questions', 'activity']],
};
// Where a part named in an answer is found.
const HOME = { reach: ['use', 'website'], countries: ['places', 'countries'], impact: ['today', 'impact'] };
for (const [view, [, rows]] of Object.entries(VIEWS)) for (const id of rows.flat()) if (!id.startsWith('list:')) HOME[id] ??= [view, id];
const FILTERS = [['type', 'Disease or type', 'All'], ['stage', 'Stage', 'Any'], ['country', 'Country', 'All'], ['region', 'Region', 'All'], ['source', 'Source', 'All'], ['organisation', 'Organisation', 'All'], ['strength', 'Overlap match', 'Any'], ['state', 'Overlap state', 'Any']];
const KEYS = [...FILTERS.map(([k]) => k), 'q'];

let at; let key = ''; let data; let records; let waiting; let call;
function readAddress() {
  const p = new URLSearchParams(location.search);
  at = { view: Object.hasOwn(VIEWS, p.get('view') ?? '') ? p.get('view') : 'today', days: [7, 30, 90].includes(Number(p.get('days'))) ? Number(p.get('days')) : 30, open: p.get('open') };
  for (const k of KEYS) at[k] = p.get(k) || null;
}
function writeAddress(push = false) {
  const p = new URLSearchParams(location.search);
  for (const [k, v] of Object.entries(at)) if (v && !(k === 'view' && v === 'today') && !(k === 'days' && v === 30)) p.set(k, v); else p.delete(k);
  const text = p.size ? `?${p}` : location.pathname;
  if (push) history.pushState(null, '', text); else history.replaceState(null, '', text);
}
const chosen = () => Object.fromEntries(KEYS.filter((k) => at[k]).map((k) => [k, at[k]]));
const query = () => new URLSearchParams({ days: at.days, ...chosen() });
readAddress();
try { key = sessionStorage.getItem('usage-key') ?? ''; } catch { /* storage is off */ }
const headers = () => (key ? { 'X-Api-Key': key } : {});
async function read(name, signal, q = query()) {
  const res = await fetch(`v1/${name}?${q}`, { headers: headers(), signal });
  if (!res.ok) throw Object.assign(new Error(String(res.status)), { status: res.status });
  return res.json();
}

const none = (text) => el('p', { class: 'none', text });
const impact = createImpact({ go });
// A part that cannot be read is named in "missing". "website" there only means that it has sent nothing yet.
const has = (d, id) => d[id] && !d.missing.includes(id);
const weights = (o) => { const list = data.countries ?? []; return (list.find((c) => c.name === o.country) ?? (list.length === 1 ? list[0] : null))?.rules?.weights ?? null; };
const wrap = (name, ...inside) => el('section', { id: name, 'aria-labelledby': `${name}-title` }, inside);
const titled = (name, text) => el('h2', { id: `${name}-title`, text });
function drawList(name, ctx) {
  const items = name === 'countries' ? data.countries : records?.[name];
  if (name === 'countries' && !(items?.length > 1 || items?.[0]?.rules)) return null;
  if (!items) return wrap(name, titled(name, first(name)), none('This list could not be read just now.'));
  return wrap(name, listOf(name, items, ctx), name !== 'countries' && records?.cutShort && el('p', { class: 'sub', text: 'There are more than this page can list. Filter to see the others.' }));
}
function drawPart(id, ctx) {
  if (id === 'impact') return has(data, 'impact') && records ? impact.set(data.impact, records.overlaps) : wrap(id, titled(id, 'Does the calendar help?'), none('This part could not be read just now.'));
  const p = PARTS.find((x) => x.id === id); const source = p.from ?? id;
  if ((id === 'activity' && !data.activity) || (id === 'visits' && !data.report)) return null;
  const deaf = Object.keys(chosen()).length > 0 && data.filters.ignoredBy.includes(source);
  return wrap(id, titled(id, p.title), p.about && el('p', { class: 'sub', text: p.about }), deaf && el('p', { class: 'sub', text: 'Filters do not change this part.' }),
    p.without || has(data, source) ? p.draw(data, ctx) : none('This part could not be read just now. The others are up to date.'));
}
function part(id) {
  const ctx = { go, records, weights, open: at.open, opened: (kind, row, open) => { if (open) at.open = row; else if (at.open === row) at.open = null; else return; writeAddress(); } };
  const name = id.replace('list:', '');
  // One part that cannot be drawn never takes the others with it.
  try { return id === name ? drawPart(id, ctx) : drawList(name, ctx); } catch (error) { console.error(id, error); return wrap(name, titled(name, PARTS.find((x) => x.id === name)?.title ?? first(name)), none('This part could not be shown.')); }
}
function heading() {
  const d = data; const c = d.calendar;
  const bare = d.content?.campaigns === 0 && !Object.keys(chosen()).length;
  const today = at.view === 'today';
  return el('div', { class: 'head' }, el('div', {}, el('h1', { tabindex: '-1', text: today ? headline(d) : VIEWS[at.view][0] }),
    el('p', { class: 'sub', text: `${d.sample ? 'Sample data. ' : ''}Last ${d.period.days} days: ${span(d.period.from, d.period.to)}. ${c.lastRead ? `Calendar read ${time(c.lastRead)}.` : 'The calendar has not been read yet.'}` }),
    bare && el('p', { text: 'The figures start when the first campaign is added.' }),
    c.url && today && el('a', { href: c.url, target: '_blank', rel: 'noopener', text: 'Open the calendar' })),
  today && !bare && el('dl', { class: 'glance' }, glance(d)));
}
// The website's row of diseases, on the views that show campaigns. The rarer types are in the filters.
const PILLS = ['overlaps', 'places', 'campaigns'];
function pills() {
  const all = data.filters.choices.type ?? [];
  if (!PILLS.includes(at.view) || all.length < 2) return null;
  const some = all.slice(0, 6);
  if (at.type && !some.some((x) => x.value === at.type)) some.push(all.find((x) => x.value === at.type) ?? { value: at.type, name: at.type, count: 0 });
  return el('div', { class: 'pills', role: 'group', 'aria-label': 'Disease or type' }, some.map((x) => { const g = GROUPS[diseaseOf({ type: x.name })]; return el('button', { type: 'button', class: 'pill', style: `--c:${g.colour}`, 'data-type': x.value, 'aria-pressed': String(at.type === x.value), onclick: async () => { await choose('type', at.type === x.value ? null : x.value); main.querySelector(`[data-type="${CSS.escape(x.value)}"]`)?.focus({ preventScroll: true }); } }, drawn(g.icon, 16), x.name, el('b', { text: num(x.count) })); }));
}
function draw() {
  const { calendar: c } = data;
  const folds = [...main.querySelectorAll('details[open][id]')].map((n) => n.id);
  const blocks = VIEWS[at.view][1].map((row) => {
    if (!Array.isArray(row)) return part(row);
    return el('div', { class: 'wide-narrow' }, row.map(part));
  });
  main.className = '';
  main.replaceChildren(...[heading(), pills(), c.problem && el('p', { class: 'warn', role: 'status', text: c.lastRead ? `The calendar could not be read just now. These figures are from ${time(c.lastRead)}.` : 'The calendar could not be read. Figures appear once it can.' }), ...blocks].filter(Boolean));
  for (const id of folds) { const n = $(id); if (n) n.open = true; }
  for (const a of nav.children) if (a.dataset.view === at.view) { a.setAttribute('aria-current', 'page'); nav.scrollLeft = a.offsetLeft - nav.offsetLeft - 24; } else a.removeAttribute('aria-current');
  document.title = `${VIEWS[at.view][0]}. Health Campaign Calendar: usage`;
  drawFilters();
}

// ---- Filters and search
const search = el('input', { id: 'search', type: 'search', maxlength: '100', autocomplete: 'off', placeholder: 'Search campaigns or places', 'aria-label': 'Search campaigns, places or organisations' });
find.append(search);
find.addEventListener('submit', (e) => { e.preventDefault(); typed(); });
let typing;
function typed() { clearTimeout(typing); const q = search.value.trim() || null; if (q === at.q) return; choose('q', q); }
search.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(typed, 350); });
function choose(k, v) { at[k] = v; at.open = null; writeAddress(); return load(); }
function clearAll() { for (const k of KEYS) at[k] = null; at.open = null; writeAddress(); }

const picks = new Map(FILTERS.map(([k]) => [k, el('select', { id: `f-${k}`, onchange: (e) => choose(k, e.target.value || null) })]));
const fields = new Map(FILTERS.map(([k, label]) => [k, el('div', {}, el('label', { for: `f-${k}`, text: label }), picks.get(k))]));
const hide = el('input', { type: 'checkbox', onchange: () => { hideNames(hide.checked); draw(); } });
panel.append(el('div', { class: 'fields' }, [...fields.values()]), el('label', { class: 'check' }, hide, el('span', { text: 'Hide the names of organisations' })), el('button', { class: 'ghost', text: 'Close' }));
panel.addEventListener('submit', (e) => { e.preventDefault(); panel.hidePopover(); });
panel.addEventListener('toggle', (e) => { filterButton.setAttribute('aria-expanded', String(e.newState === 'open')); });
panel.addEventListener('beforetoggle', (e) => { if (e.newState !== 'open') return; const b = filterButton.getBoundingClientRect(); panel.style.setProperty('--top', `${b.bottom + 6}px`); panel.style.setProperty('--right', `${Math.max(12, document.documentElement.clientWidth - b.right)}px`); });
addEventListener('scroll', () => { if (panel.matches(':popover-open') && !panel.contains(document.activeElement)) panel.hidePopover(); }, { passive: true });

const NAMED = { strength: (x) => `${first(x.name)} match`, state: (x) => STATE[x.value] ?? first(x.name), stage: (x) => ({ ongoing: 'Running', completed: 'Finished', unknown: 'Not given' })[x.value] ?? first(x.name), organisation: (x) => who(x.name) };
const named = (k, x) => (NAMED[k] ?? ((o) => o.name))(x);
function drawFilters() {
  if (document.activeElement !== search) search.value = at.q ?? '';
  const shown = [];
  for (const [k, , all] of FILTERS) {
    const select = picks.get(k); const list = data.filters.choices[k] ?? [];
    // A choice from a shared address that is no longer there still shows what is chosen.
    const options = at[k] && !list.some((x) => x.value === at[k]) ? [...list, { value: at[k], name: at[k], count: 0 }] : list;
    select.replaceChildren(el('option', { value: '', text: all }), ...options.map((x) => el('option', { value: x.value, text: `${named(k, x)} (${num(x.count)})` })));
    select.value = at[k] ?? ''; fields.get(k).hidden = list.length < 2 && !at[k];
    if (at[k]) shown.push([k, named(k, options.find((x) => x.value === at[k]))]);
  }
  filterButton.textContent = shown.length ? `Filters (${shown.length})` : 'Filters';
  if (at.q) shown.push(['q', `“${at.q}”`]);
  chips.hidden = !shown.length;
  const total = (data.filters.choices.country ?? []).reduce((n, x) => n + x.count, 0);
  chips.replaceChildren(...(shown.length ? [el('p', { role: 'status', text: data.content ? `${num(data.content.campaigns)} of ${count(total, 'campaign')}` : '' }), ...shown.map(([k, text]) => el('button', { type: 'button', class: 'chip', 'aria-label': `Remove ${text}`, onclick: () => { choose(k, null); search.focus(); } }, el('span', { text }))), el('button', { type: 'button', class: 'link', text: 'Clear all', onclick: () => { clearAll(); load(); search.focus(); } })] : []));
}

// ---- Going somewhere on the page. Every step is a step back in the browser too.
async function go({ to, ...next }) {
  if (side.open) side.close();
  const was = String(query());
  Object.assign(at, next); writeAddress(true);
  if (String(query()) !== was) await load(); else draw();
  if (at.open) return toRow();
  const target = to && $(`${to}-title`);
  if (target) { target.scrollIntoView(); target.tabIndex = -1; target.focus({ preventScroll: true }); } else { scrollTo(0, 0); main.querySelector('h1')?.focus({ preventScroll: true }); }
}
async function toRow() {
  const row = () => main.querySelector(`details[data-id="${CSS.escape(at.open)}"]`);
  // The filters may leave out the very thing somebody wants to open.
  if (!row() && Object.keys(chosen()).length) { const { open } = at; clearAll(); at.open = open; writeAddress(); await load(); note('The filters were cleared to show it.'); }
  if (!row()) return note('It is no longer in the calendar.');
  row().scrollIntoView({ block: 'start' }); row().querySelector('summary').focus({ preventScroll: true });
}
nav.append(...Object.entries(VIEWS).map(([view, [text]]) => el('a', { href: `?view=${view}`, 'data-view': view, text, onclick: (e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); go({ view, open: null }); } })));
addEventListener('popstate', async () => { const was = String(query()); readAddress(); check(); if (!data) return; if (String(query()) !== was) await load(); else draw(); if (at.open) toRow(); });

const controls = [nav, askButton, period, find, filterButton];
async function load() {
  call?.abort(); call = new AbortController(); const { signal } = call; const asked = { ...at };
  main.setAttribute('aria-busy', 'true');
  const limit = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
  try {
    const [next, list] = await Promise.all([read('overview', limit), read('records', limit).catch((error) => { if (error.status === 401 || signal.aborted) throw error; console.error(error); return null; })]);
    data = next; records = list; load.good = asked; $('new').hidden = true;
    try { sessionStorage.setItem('usage-key', key); } catch { /* storage is off */ }
    for (const n of controls) n.hidden = false;
    draw();
  } catch (error) {
    if (signal.aborted) return;
    if (error.status === 401) return askKey(Boolean(key));
    console.error(error);
    if (data) { const { view, open } = at; at = { ...load.good, view, open }; writeAddress(); check(); search.value = at.q ?? ''; draw(); note('That could not be read. What you saw before is still shown.'); } else plainPage(el('h1', { text: 'The figures could not be read' }), el('p', { text: 'The calendar itself is not affected.' }), el('button', { class: 'solid', type: 'button', text: 'Try again', onclick: () => load() }));
  } finally { if (!signal.aborted) main.removeAttribute('aria-busy'); }
}
const plainPage = (...inside) => { main.className = 'plain'; main.replaceChildren(...inside); };
let gone;
const note = (text, button) => { const n = $('new'); clearTimeout(gone); n.replaceChildren(...[el('span', { text }), button].filter(Boolean)); n.hidden = false; if (!button) gone = setTimeout(() => { n.hidden = true; }, 8000); };
function askKey(wrong) {
  for (const n of [...controls, chips]) n.hidden = true;
  const input = el('input', { id: 'key', type: 'password', autocomplete: 'off', required: true, 'aria-invalid': wrong ? 'true' : null, 'aria-describedby': 'key-about' });
  plainPage(el('h1', { text: 'This page is for the team that runs the calendar' }), el('form', { onsubmit: (e) => { e.preventDefault(); key = input.value.trim(); load(); } }, el('p', { id: 'key-about', class: wrong ? 'hit' : null, role: wrong ? 'alert' : null, text: wrong ? 'That access code did not work. Check it and try again.' : 'It shows the names of organisations, so it needs an access code.' }), el('label', { for: 'key', text: 'Access code' }), input, el('button', { class: 'solid', text: 'Open' })));
  input.focus();
}
const check = () => { period.querySelector(`[value="${at.days}"]`).checked = true; };
check();
period.addEventListener('change', (e) => { at.days = Number(e.target.value); writeAddress(); load(); });

// New figures never move the page under somebody who is reading. They are offered.
const same = (d) => JSON.stringify({ ...d, at: null, calendar: { ...d.calendar, lastRead: null } });
setInterval(async () => {
  if (!data || document.hidden || side.open || !$('new').hidden || main.hasAttribute('aria-busy')) return;
  const asked = String(query());
  try { waiting = await read('overview', AbortSignal.timeout(20000)); if (asked === String(query()) && same(waiting) !== same(data)) note('There are new figures.', el('button', { type: 'button', text: 'Show them', onclick: async () => { await load(); main.querySelector('h1').focus({ preventScroll: true }); } })); } catch { /* the next try may work */ }
}, 60000);

// ---- The question box. Ready questions are answered from the page itself, at no cost. Own words go to the server.
const READY = [
  ['What needs us today?', (d) => [d.decide ? headline(d) : 'That part could not be read just now.', 'decide']],
  ['Which places should join next?', (d) => { const p = d.questions?.unknownPlaces ?? []; return [p.length ? `People asked about ${p.slice(0, 3).map((x) => `${x.name} (${count(x.count, 'time')})`).join(', ')}, and no campaign is listed there.` : 'Every place people asked about has a campaign.', 'questions']; }],
  ['Which campaigns should be checked?', (d) => { const h = d.health?.notCheckedLately ?? []; return [h.length ? `${h[0].name} starts in ${count(h[0].startsInDays, 'day')} and was last changed on ${date(h[0].lastChange)}.${h.length > 1 ? ` ${h.length - 1} more like it.` : ''}` : d.health ? 'No campaign that starts soon is waiting for a check.' : 'That part could not be read just now.', 'health']; }],
];
function openAsk() {
  const talk = el('div', { class: 'talk', role: 'log', 'aria-live': 'polite' });
  const input = el('input', { id: 'q', type: 'text', maxlength: '300', autocomplete: 'off' });
  const say = (q, [text, show]) => { const home = HOME[show]; const a = el('div', {}, el('p', { class: 'asked', dir: 'auto', text: q }), el('p', { dir: 'auto', text }), home && el('button', { type: 'button', class: 'link', text: 'Show it on the page', onclick: () => go({ view: home[0], open: null, to: home[1] }) })); talk.append(a); a.scrollIntoView({ block: 'nearest' }); return a; };
  const form = el('form', { onsubmit: async (e) => {
    e.preventDefault(); const q = input.value.trim(); if (!q || form.busy) return;
    form.busy = true; input.value = ''; const a = say(q, ['Looking at the figures…']); let out;
    try { const res = await fetch('v1/ask', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers() }, body: JSON.stringify({ question: q, days: data.period.days, filters: chosen() }), signal: AbortSignal.timeout(40000) }); const got = await res.json(); out = res.ok ? [plain(got.text, names(data)), got.show] : [got.error.message]; if (!res.ok) input.value = q; } catch { out = ['I could not answer just now. The figures on the page still work.']; input.value = q; }
    a.remove(); say(q, out); form.busy = false; input.focus();
  } }, el('label', { for: 'q', text: 'Your question' }), el('div', { class: 'line' }, input, el('button', { class: 'solid', text: 'Ask' })), el('p', { class: 'sub', text: Object.keys(chosen()).length ? 'Only the figures of this page are used, with your filters.' : 'Only the figures of this page are used.' }));
  // Without AI only the ready questions work.
  const foot = data.asks === false ? el('p', { class: 'off sub', text: 'Questions in your own words are off just now. The ready ones work.' }) : form;
  side.replaceChildren(el('div', { class: 'side-top' }, el('h2', { id: 'side-title', text: 'Ask about these figures' }), el('button', { type: 'button', class: 'close', 'aria-label': 'Close', onclick: () => side.close() })), el('div', { class: 'side-body' }, el('div', { class: 'ready' }, READY.map(([q, a]) => el('button', { type: 'button', text: q, onclick: () => say(q, a(data)) }))), talk), foot);
  side.showModal(); (foot === form ? input : side.querySelector('.ready button')).focus();
}
askButton.addEventListener('click', openAsk);
side.addEventListener('click', (e) => { if (e.target === side) side.close(); });
load().then(() => { if (data && at.open) toRow(); });
