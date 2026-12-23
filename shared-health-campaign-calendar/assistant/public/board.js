// The chart beside the chat. It shows the campaigns each answer speaks of and fades the others.
import { el } from './parts/dom.js';
import { diseaseOf, GROUPS } from './parts/disease.js';
import { addHow } from './how.js';

const DAY = 86400000;
const num = (d) => Math.round(Date.parse(`${d}T00:00:00Z`) / DAY);
const iso = (n) => new Date(n * DAY).toISOString().slice(0, 10);
const chart = document.querySelector('#chart');
const sub = document.querySelector('#sub');
const all = document.querySelector('#all');
const chat = document.querySelector('campaign-assistant');
const date = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
let summary = '';

// The kind of campaign fits on a bar, its full name does not: "SMC", "Polio". A word that still does not fit is left out.
const short = (type) => type.match(/\(([^)]+)\)/)?.[1] ?? type;
const fit = () => chart.querySelectorAll('.c').forEach((b) => { b.classList.remove('bare'); b.classList.toggle('bare', b.scrollWidth > b.clientWidth); });
addEventListener('resize', fit);

function draw({ campaigns, today, sample }) {
  const districts = new Map();
  for (const c of campaigns) for (const a of c.areas) {
    if (a.end < today) continue;
    if (!districts.has(a.key)) districts.set(a.key, { name: a.district, region: a.region ?? 'Other places', bars: [] });
    districts.get(a.key).bars.push({ c, start: num(a.start), end: num(a.end) + 1 });
  }
  const ends = [...districts.values()].flatMap((d) => d.bars.map((b) => b.end));
  const from = num(today) - 7;
  const to = Math.min(Math.max(from + 60, ...ends) + 3, from + 150);
  const at = (n) => ((Math.max(n, from) - from) / (to - from)) * 100;
  const months = [];
  for (let n = from; n < to; n += 1) if (n === from || iso(n).endsWith('-01')) months.push(n);
  if (months.length > 1 && months[1] - months[0] < (to - from) / 5) months.shift();
  const monthName = (n) => new Date(n * DAY).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });
  chart.replaceChildren(el('div', { class: 'months' }, el('span'), el('div', { class: 'scale' }, months.map((n) => el('span', { style: `left:${at(n)}%`, text: monthName(n) })))));
  const regions = Map.groupBy([...districts.values()].sort((a, b) => a.region.localeCompare(b.region) || a.name.localeCompare(b.name)), (d) => d.region);
  for (const [region, list] of regions) {
    chart.append(el('h2', { text: region }));
    for (const d of list) {
      const lanes = [];
      const hot = [];
      d.bars.sort((a, b) => a.start - b.start);
      d.bars.forEach((b, i) => {
        b.lane = lanes.findIndex((end) => end <= b.start);
        if (b.lane < 0) b.lane = lanes.length;
        lanes[b.lane] = b.end;
        for (const o of d.bars.slice(i + 1)) if (o.start < b.end) hot.push([o.start, Math.min(o.end, b.end)]);
      });
      const inside = (x) => x[1] > from && x[0] < to;
      chart.append(el('div', { class: 'district' }, el('b', { text: d.name }), el('div', { class: 'lanes', style: `height:${lanes.length * 29 + 9}px` },
        months.map((n) => el('span', { class: 'tick', style: `left:${at(n)}%` })), hot.filter(inside).map(([s, e]) => el('span', { class: 'hot', style: `left:${at(s)}%;width:${at(Math.min(e, to)) - at(s)}%` })), el('span', { class: 'today', style: `left:${at(num(today))}%` }),
        d.bars.filter((b) => inside([b.start, b.end])).map((b) => el('button', { type: 'button', class: 'c', 'data-id': b.c.id, 'data-usage': 'campaign_opened', title: `${b.c.name}, ${b.c.type}, ${date(iso(b.start))} to ${date(iso(b.end - 1))}, from ${b.c.source}`, style: `--c:${GROUPS[diseaseOf(b.c)].colour};top:${b.lane * 29 + 5}px;left:${at(b.start)}%;width:${at(Math.min(b.end, to)) - at(b.start)}%`, 'aria-label': `${b.c.name}, ${b.c.type}, ${date(iso(b.start))} to ${date(iso(b.end - 1))}, from ${b.c.source}`, text: short(b.c.type), onclick: () => chat.ask(`Tell me about ${b.c.name}`) })))));
    }
  }
  fit();
  const groups = [...new Set(campaigns.map(diseaseOf))];
  document.querySelector('#groups').replaceWith(...Object.entries(GROUPS).filter(([k]) => groups.includes(k)).map(([, g]) => el('span', {}, el('i', { class: 'k', style: `background:${g.colour}` }), g.name)));
  document.querySelector('#sample').hidden = !sample;
  summary = `${campaigns.length} running or coming from ${date(today)}.`;
  sub.textContent = campaigns.length ? summary : 'No campaign is running or coming.';
}
function mark(ids) {
  const wanted = new Set(ids ?? []);
  const bars = [...chart.querySelectorAll('.c')];
  const found = bars.filter((b) => wanted.has(b.dataset.id));
  bars.forEach((b) => b.classList.toggle('on', wanted.has(b.dataset.id)));
  chart.classList.toggle('picked', found.length > 0);
  all.hidden = !found.length;
  const shown = new Set(found.map((b) => b.dataset.id)).size;
  if (summary) sub.textContent = shown ? `Showing the ${shown === 1 ? 'campaign' : `${shown} campaigns`} from the answer.` : summary;
  found[0]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
all.addEventListener('click', () => mark(null));
chat.addEventListener('campaign-assistant:answer', (e) => mark(e.detail.campaignIds));
async function load() {
  try {
    const res = await fetch('v1/board');
    if (!res.ok) throw new Error();
    draw(await res.json());
  } catch { sub.textContent = 'The campaigns could not be read. Reload the page to try again.'; }
}
addHow({ chat, board: document.querySelector('.board') });
load();
