// Days on a small time line. The chat's cards and the usage page draw campaigns the same way.
import { drawn, el } from './dom.js';
import { GROUPS, diseaseOf } from './disease.js';

const DAY = 86400000;
export const num = (d) => Math.round(Date.parse(`${d}T00:00:00Z`) / DAY);
export const iso = (n) => new Date(n * DAY).toISOString().slice(0, 10);

// From the first to the last of these days. Whatever is outside is cut at the edge.
export function scale(days) {
  const a = Math.min(...days.map(num));
  const b = Math.max(...days.map(num)) + 1;
  const at = (n) => ((Math.min(Math.max(n, a), b) - a) / (b - a)) * 100;
  return { a, b, style: (s, e) => `left:${at(num(s))}%;width:${at(num(e) + 1) - at(num(s))}%`, left: (d) => `left:${at(num(d))}%` };
}
export const mark = (z, s, e, cls, more = '') => el('span', { class: cls, style: `${z.style(s, e)}${more}` });
export const bar = (z, c) => mark(z, c.start, c.end, 'bar', `;background:${GROUPS[diseaseOf(c)].colour}`);
export const rail = (...inside) => el('span', { class: 'rail', 'aria-hidden': 'true' }, inside);
export const badge = (c, size = 18) => { const g = GROUPS[diseaseOf(c)]; return el('span', { class: 'badge', style: `color:${g.colour};background:${g.tint}`, 'aria-hidden': 'true' }, drawn(g.icon, size)); };
