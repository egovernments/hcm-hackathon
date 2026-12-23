// With the calendar and without it. Every tile is one overlap. The side without is an estimate, and says so. The same rule runs in
// src/usage/overview.js, which does the counting; here it only places the tiles, so they always add up to the counts.
import { badge } from '../parts/time.js';
import { tip } from './charts.js';
import { count, el, num } from './words.js';

const calm = matchMedia('(prefers-reduced-motion: reduce)');
const MOST = 24;
export function standsOn(o, day, helped) {
  if (!o.found || !o.begins || o.found > day) return null;
  const over = o.over && o.over <= day && o.over < o.begins;
  if (over && o.withCalendar === 'settled') { if (helped) return 'settled'; } else if (over) return 'closed';
  return o.begins <= day ? 'wentAhead' : 'waiting';
}
const GROUP = [
  ['settled', 'Settled in time', 'Settled in time'],
  ['waiting', 'Not settled yet', 'Nobody has noticed'],
  ['wentAhead', 'Went ahead on the same days', 'Would have gone ahead'],
];

export function createImpact({ go }) {
  let data; let records; let day; let off = false;
  const tiles = new Map();
  const title = el('h2', { id: 'impact-title', text: 'Does the calendar help?' });
  const word = el('p', { class: 'say', 'aria-live': 'polite' });
  const side = (text, value) => el('button', { type: 'button', text, onclick: () => { if (off !== value) { off = value; show(true); } } });
  const choice = [side('With the calendar', false), side('Without it', true)];
  const compare = el('div', { class: 'seg', role: 'group', 'aria-label': 'Compare' }, choice);
  const groups = GROUP.map(([state, on, without]) => { const g = { state, on, without, n: el('b'), name: el('span'), list: el('ul') }; g.node = el('div', { class: `group ${state}` }, el('h3', {}, g.n, g.name), g.list); return g; });
  const foot = el('ul', { class: 'effects' });
  const node = el('section', { id: 'impact', 'aria-labelledby': 'impact-title' }, el('div', { class: 'title-line' }, title, compare), word, el('div', { class: 'groups' }, groups.map((g) => g.node)), foot);

  const tile = (o) => {
    if (!tiles.has(o.id)) {
      const b = el('button', { type: 'button', 'aria-label': `${o.names.join(' and ')}. Open it`, onclick: () => go({ view: 'overlaps', open: o.id }) }, badge(o.a ?? o.b ?? {}, 18));
      tiles.set(o.id, el('li', {}, tip(b, o.names.join(' and '), o.places[0], o.withCalendar === 'settled' && o.how && `Settled: ${o.how}`)));
    }
    return tiles.get(o.id);
  };
  function show(move = false) {
    const counts = off ? data.withoutCalendar : data.withCalendar;
    const before = new Map([...tiles].filter(([, n]) => n.isConnected).map(([id, n]) => [id, n.getBoundingClientRect()]));
    choice.forEach((b, i) => b.setAttribute('aria-pressed', String(off === Boolean(i))));
    for (const g of groups) {
      const mine = records.filter((o) => standsOn(o, day, !off) === g.state);
      const saved = (o) => off && standsOn(o, day, true) === 'settled';
      mine.sort((a, b) => saved(b) - saved(a) || b.begins.localeCompare(a.begins));
      g.n.textContent = num(counts[g.state] ?? 0); g.name.textContent = off ? g.without : g.on;
      g.list.replaceChildren(...mine.slice(0, MOST).map((o) => { const n = tile(o); n.classList.toggle('saved', Boolean(saved(o))); return n; }), ...(mine.length > MOST ? [el('li', { class: 'sub', text: `and ${num(mine.length - MOST)} more` })] : []));
    }
    foot.hidden = off;
    const { settled } = data.withCalendar;
    const more = (data.withoutCalendar.wentAhead ?? 0) - (data.withCalendar.wentAhead ?? 0);
    word.textContent = !settled ? 'No overlap has been settled yet. Once teams agree on one, this shows what the calendar changed.'
      : off ? `An estimate: if nobody had been told, ${more > 0 ? `${count(more, 'more overlap')} would have gone ahead by now.` : 'none would have gone ahead yet, but nobody would know.'} The outlined ones were settled with the calendar.`
        : `${count(settled, 'overlap')} ${settled === 1 ? 'was' : 'were'} settled before the campaigns began.`;
    if (!move || calm.matches) return;
    for (const [id, n] of tiles) {
      const from = before.get(id);
      if (!n.isConnected || !from) continue;
      const to = n.getBoundingClientRect(); const x = from.left - to.left; const y = from.top - to.top;
      if (Math.abs(x) + Math.abs(y) > 1) n.animate([{ transform: `translate(${x}px,${y}px)` }, { transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
  }
  return {
    set(impact, overlaps) {
      data = impact; records = overlaps; day = impact.days.at(-1).day; tiles.clear();
      const effects = [[impact.datesMoved, 'moved their dates'], [impact.runTogether, 'run together'], [impact.placesChanged, 'changed places']];
      foot.replaceChildren(...effects.filter(([n]) => n).map(([n, text]) => el('li', {}, el('b', { text: num(n) }), ` ${text}`)));
      // With nothing settled both sides are the same, so there is nothing to compare.
      compare.hidden = !impact.withCalendar.settled; if (compare.hidden) off = false;
      show(); return node;
    },
  };
}
