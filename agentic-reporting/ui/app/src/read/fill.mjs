// How the boxes of a report made from a dashboard share the width, tab by tab, so no large empty area is left beside or under one.
// A long list takes the full width with its rows in two columns, a box alone takes the full width, and otherwise the next box goes into the shorter column.
export const isTab = (h) => h.startsWith('<h2 class="rd-tab">');
const isEnd = (h) => h.startsWith('<section class="rd-end">'), rows = (h) => (h.replace(/<details>[\s\S]*?<\/details>/g, "").match(/<li>/g) ?? []).length, isLong = (h) => /class="rd-bars"/.test(h) && rows(h) > 6;
/** About how high a box is in half the width, in pixels. Close enough to choose a column; the page itself evens out the rest. */
export function height(h) {
  const count = (re) => (h.match(re) ?? []).length; if (/<svg/.test(h)) return 480;
  const texts = [...h.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)].reduce((a, m) => a + 12 + 24 * Math.ceil(m[1].replace(/<[^>]+>/g, "").length / 72), 0), figures = /class="rd-figures"/.test(h) ? Math.ceil(count(/<dt>/g) / 3) * 68 : 0;
  return 84 + texts + figures + (/class="rd-days"/.test(h) ? 112 : 0) + rows(h) * (/class="rd-list"/.test(h) ? 28 : /class="rd-lines/.test(h) ? 40 : 58) + count(/class="rd-note"/g) * 24;
}
const LOOSE = 60, FAR = 260;
/** Boxes that follow each other, in two columns. null when they can't be even: then the last one is better off alone. */
export function split(l) { const to = [], sum = [0, 0]; for (const h of l) { const k = sum[1] < sum[0] ? 1 : 0; to.push(k); sum[k] += height(h) + 20; } return { to, gap: Math.abs(sum[0] - sum[1]) }; }
const wide = (h) => h.replace(/^<section(?: class="([^"]*)")?>/, (_m, c) => `<section class="${c ? c + " " : ""}rd-full${isLong(h) ? " rd-long" : ""}">`);
function even(l) {
  if (!l.length) return ""; if (l.length === 1) return wide(l[0]); const all = split(l), rest = split(l.slice(0, -1));
  if (l.length === 2 ? all.gap > FAR : all.gap > LOOSE && rest.gap < all.gap) return even(l.slice(0, -1)) + wide(l.at(-1));
  // On a phone and on paper the boxes keep the order of the report: `order` says it.
  return `<div class="rd-two rd-fill">${[0, 1].map((k) => `<div>${l.map((h, i) => all.to[i] === k ? h.replace(/^<section/, `<section style="order:${i}"`) : "").join("")}</div>`).join("")}</div>`;
}
export function filled(parts) {
  if (!parts.some(isTab)) return parts.join(""); let out = "", run = []; const flush = () => { out += even(run); run = []; };
  for (const h of parts) if (isTab(h) || isEnd(h) || isLong(h) || !h.startsWith("<section")) { flush(); out += isLong(h) ? wide(h) : h; } else run.push(h);
  flush(); return out;
}
