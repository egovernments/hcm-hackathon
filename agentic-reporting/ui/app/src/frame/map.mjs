// The coloured map of an area, one drawing for Home and for the reading pages: plain SVG text, no React. Styles: map.css, beside this file.
//   areasSvg({ width: 592, title: "Target reached, by district", places: [{ name, group: "Zemebodor", at: [lat, lon], share: 0.51, status: "LOW", value: "51%", href, label }] })
// One area for each place, around the middle of its records and coloured by its status. These are not borders, and the page has to say so.
// Only for places whose position the reader may see. Partners get no map: the caller must not come here for them.
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
/** The outline around some points, as corners in order. */
const hull = (pts) => { const s = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]), turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), half = (l) => { const h = []; for (const p of l) { while (h.length > 1 && turn(h.at(-2), h.at(-1), p) <= 0) h.pop(); h.push(p); } h.pop(); return h; }; return [...half(s), ...half([...s].reverse())]; };
/** The part of a shape that is nearer to a than to b. */
const nearer = (shape, a, b) => { const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, dx = b[0] - a[0], dy = b[1] - a[1], side = (p) => (p[0] - mx) * dx + (p[1] - my) * dy, out = [];
  shape.forEach((p, i) => { const q = shape[(i + 1) % shape.length], sp = side(p), sq = side(q); if (sp <= 0) out.push(p); if (sp < 0 !== sq < 0 && sp !== sq) { const t = sp / (sp - sq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); } }); return out; };
/** The name on 1, 2, 3… lines, the evenest way for each. */
const wraps = (name) => { const w = name.split(" "), out = []; for (let most = name.length; most >= Math.max(...w.map((x) => x.length)); most--) { const l = [""]; for (const x of w) { const at = l.at(-1); if (at && at.length + 1 + x.length > most) l.push(x); else l[l.length - 1] = at ? at + " " + x : x; } out[l.length - 1] = l; } return out.filter(Boolean); };
const holds = (shape, x, y, gap) => { let way = 0; return shape.every((a, i) => { const b = shape[(i + 1) % shape.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]); if (len < .5) return true; const d = ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / len; way ||= Math.sign(d); return d * way >= gap; }); };
const middle = (l) => { let s = 0, x = 0, y = 0; l.forEach((a, i) => { const b = l[(i + 1) % l.length], k = a[0] * b[1] - b[0] * a[1]; s += k; x += (a[0] + b[0]) * k; y += (a[1] + b[1]) * k; }); return s ? [x / (3 * s), y / (3 * s)] : l[0]; };
/** Where the share and the name go: wholly inside the shape, on as few lines as possible. Null when the name doesn't fit anywhere in it. */
function label(shape, pin, value, name) {
  const m = middle(shape), spots = [[0, 0], [0, -8], [0, 8], [-8, 0], [8, 0], [-14, -8], [14, -8], [-14, 8], [14, 8], [0, -16], [0, 16], [-22, 0], [22, 0]].flatMap(([a, b]) => [[pin[0] + a, pin[1] + b], [m[0] + a, m[1] + b]]);
  for (const lines of wraps(name)) for (const [x, y] of spots) { const top = y - (20 + 16 * lines.length) / 2, rows = [[value.length * 5.4, top, top + 18], ...lines.map((l, i) => [l.length * 3.6, top + 20 + 16 * i, top + 34 + 16 * i])]; if (rows.every(([h, a, b]) => holds(shape, x - h, a, 2) && holds(shape, x + h, a, 2) && holds(shape, x - h, b, 2) && holds(shape, x + h, b, 2))) return { x, top, lines }; }
  return null;
}
/** The one place that is clearly the lowest: every place has its share, and this one is at least a whole point under all others. A place without a figure (no records, held back) could be lower still, so then there is none. */
export const lowestOf = (l) => { if (l.length < 2 || l.some((p) => typeof p.share !== "number")) return null; const [a, b] = [...l].sort((x, y) => x.share - y.share); return b.share - a.share >= .01 && Math.round(a.share * 1000) < Math.round(b.share * 1000) ? a : null; };
const groupsOf = (l) => [...new Set(l.map((p) => p.group ?? ""))];

function draw(l, W, title, named, low) {
  const small = W < 420, la = l.map((p) => p.at[0]), lo = l.map((p) => p.at[1]), cy = (Math.min(...la) + Math.max(...la)) / 2, cx = (Math.min(...lo) + Math.max(...lo)) / 2, k = Math.cos(cy * Math.PI / 180), both = small && named, R = both ? 40 : small ? 46 : 50, pad = R + 4, top = named ? 22 : 0, most = both ? Math.min(232, 136 + 16 * l.length) : small ? 250 : 310; // two states on a phone share its height
  const s = Math.min((W - 2 * pad) / Math.max(.004, (Math.max(...lo) - Math.min(...lo)) * k), (most - top - 2 * pad) / Math.max(.004, Math.max(...la) - Math.min(...la))), H = Math.round((Math.max(...la) - Math.min(...la)) * s + 2 * pad + top);
  const pins = l.map((p) => ({ ...p, of: p.group ?? "", xy: [W / 2 + (p.at[1] - cx) * k * s, (H + top) / 2 - (p.at[0] - cy) * s] }));
  const rings = new Map(groupsOf(l).map((g) => [g, hull(pins.filter((p) => p.of === g).flatMap((p) => Array.from({ length: 24 }, (_, i) => [p.xy[0] + R * Math.cos(i * Math.PI / 12), p.xy[1] + R * Math.sin(i * Math.PI / 12)])))])), beside = [], f = (v) => v.toFixed(1); let ring = "";
  const cells = pins.map((p) => { let c = rings.get(p.of); for (const q of pins) if (q !== p) c = nearer(c, p.xy, q.xy); const [x, y] = p.xy, at = label(c, p.xy, p.value, p.name), kind = /\d/.test(p.value) ? "ar-value" : "ar-word"; if (!at) beside.push({ p, c }); if (low && p.name === low.name && p.of === (low.group ?? "")) ring = `<path class="ar-low" d="M${c.map((q) => f(q[0]) + " " + f(q[1])).join("L")}Z"/>`;
    return `<a href="${esc(p.href)}" data-status="${esc(p.status)}" aria-label="${esc(p.label ?? `${p.name}: ${p.value}`)}"><path class="ar-cell" d="M${c.map((q) => f(q[0]) + " " + f(q[1])).join("L")}Z"/><text x="${f(at?.x ?? x)}" y="${f(at ? at.top + 16 : y + 6)}" class="${kind}">${esc(p.value)}</text>${at ? at.lines.map((n, i) => `<text x="${f(at.x)}" y="${f(at.top + 33 + 16 * i)}">${esc(n)}</text>`).join("") : ""}<title>${esc(p.name)}: ${esc(p.value)}</title></a>`; });
  // A name with no room stands beside the drawing, with a thin line to its place; if there is no room there either, the tooltip and the list have it.
  const all = [...rings.values()].flat(), left = Math.min(...all.map((q) => q[0])), right = Math.max(...all.map((q) => q[0])), taken = [];
  const out = beside.map(({ p, c }) => { const east = p.xy[0] >= W / 2, edge = east ? right + 12 : left - 12, room = east ? W - edge : edge, lines = wraps(p.name).find((l) => Math.max(...l.map((n) => n.length)) * 7.2 <= room); if (!lines) return ""; const y = Math.max(14, Math.min(H - 16 * lines.length, p.xy[1] - 8 * lines.length + 12)); if (taken.some((k) => k.east === east && y < k.to && k.from < y + 16 * lines.length)) return ""; taken.push({ east, from: y, to: y + 16 * lines.length });
    const from = [p.xy[0] + (east ? 1 : -1) * (p.value.length * 5.4 + 4), p.xy[1]]; return `<g class="ar-out${east ? "" : " ar-west"}"><path d="M${f(from[0])} ${f(from[1])}L${f(edge - (east ? 4 : -4))} ${f(y - 4)}"/>${lines.map((n, i) => `<text x="${f(edge)}" y="${f(y + 16 * i)}">${esc(n)}</text>`).join("")}</g>`; });
  const over = named ? [...rings].map(([g, r]) => `<text x="${f(r.reduce((a, p) => a + p[0], 0) / r.length)}" y="${f(Math.max(14, Math.min(...r.map((p) => p[1])) - 6))}" class="ar-group">${esc(g)}</text>`) : [];
  return `<svg class="areas" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="group" aria-label="${esc(title)}">${cells.join("")}${ring}${out.join("")}${over.join("")}</svg>`;
}
/** Several states on a phone are one drawing each, so that every name fits. "" when no place has a position. */
export function areasSvg({ places, width, title }) {
  const l = places.filter((p) => p.at), gs = groupsOf(l), low = lowestOf(places); if (!l.length) return "";
  return width < 420 && gs.length > 1 ? gs.map((g) => draw(l.filter((p) => (p.group ?? "") === g), width, g, true, low)).join("") : draw(l, width, title, gs.length > 1, low);
}
