// A map part as a small picture, drawn on the server: one pin for each health facility. The rules are the editor's (src/MapFigure.tsx):
// the same pins, colours and key, the worst drawn last so it is always on top, and names only where they touch nothing.
// Homes and visits are never drawn, and partners get no pins: the data service refuses both, and so does this.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { feature } from "topojson-client";

const SHARES = ["None", "Under 20%", "20% to under 50%", "50% or more"], BANDS = ["LOW", "MODERATE", "HIGH", "NO TARGET", "LOW ACTIVITY", "NOT REPORTED"], NOT = "Not checked";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`), cap = (s) => s[0].toUpperCase() + s.slice(1).toLowerCase();
/** Only maps of health facilities, coloured by a status or a share worth checking. */
export const canDraw = (s) => { const q = s.query; return q?.kind === "points" && /^facilit/.test(q.entity ?? "") && q.label === "facility" && !!q.color && !s.mapMeasure; };

let lands = null; // read when the first map is drawn, then kept
const land = () => { if (!lands) { const w = JSON.parse(readFileSync(createRequire(import.meta.url).resolve("world-atlas/countries-50m.json"), "utf8")); lands = feature(w, w.objects.countries).features.flatMap((f) => (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates).flat()); } return lands; };

/** One pin for each place. Its colour is null when its records don't agree, such as a different status in each cycle. */
export function pinsOf(q, records) {
  const m = new Map();
  for (const r of records) { if (typeof r.lat !== "number" || typeof r.lon !== "number" || !r[q.label]) continue; const a = m.get(r[q.label]) ?? { la: 0, lo: 0, n: 0, tags: new Set() }; a.la += r.lat; a.lo += r.lon; a.n++; a.tags.add(r[q.color] ?? null); m.set(r[q.label], a); }
  return [...m].map(([name, a]) => ({ name, lat: a.la / a.n, lon: a.lo / a.n, n: a.n, tag: a.tags.size === 1 ? [...a.tags][0] : null }));
}
const isShare = (q) => /^check_share_band/.test(q.color), share = (p) => SHARES.indexOf(p.tag), band = (p) => { const t = String(p.tag ?? "").toUpperCase(); return BANDS.includes(t) ? t : null; };
/** The kinds of pin on this map, in the order of the key: { word, fill, mark, pins }. */
function kindsOf(q, pins) {
  const some = (word, fill, mark, l) => ({ word, fill, mark, pins: l });
  const list = isShare(q) ? SHARES.map((t, i) => some(t, `--seq-${2 + i}`, "dot", pins.filter((p) => share(p) === i))) : BANDS.map((b) => some(cap(b), `--status-${b.toLowerCase().replace(" ", "-")}-mark`, b === "LOW" || b === "MODERATE" ? b : b === "HIGH" ? "dot" : "dash", pins.filter((p) => band(p) === b)));
  const known = new Set(list.flatMap((k) => k.pins)), rest = pins.filter((p) => !known.has(p)), mixed = rest.filter((p) => p.n > 1 && p.tag === null), off = rest.filter((p) => p.tag === NOT), other = rest.filter((p) => !mixed.includes(p) && !off.includes(p));
  return [...list, some("Not checked in these dates", "--chart-other", "dot", off), some("Different in each cycle", "--chart-other", "dot", mixed), some("Not known", "--chart-other", "dot", other)].filter((k) => k.pins.length);
}
const shape = (r, fill, mark) => `<path d="M0 0C${-r * .5} ${-r * .9} ${-r} ${-r * 1.3} ${-r} ${-r * 2}A${r} ${r} 0 1 1 ${r} ${-r * 2}C${r} ${-r * 1.3} ${r * .5} ${-r * .9} 0 0Z" fill="var(${fill})" stroke="var(--surface)" stroke-width="1.5"/>`.replace(/-?\d+\.\d{3,}/g, (x) => (+x).toFixed(2)) + (mark === "LOW" ? `<path d="M${(-r * .55).toFixed(2)} ${(-r * 2.35).toFixed(2)}H${(r * .55).toFixed(2)}L0 ${(-r * 1.45).toFixed(2)}Z" fill="var(--surface)"/>` : mark === "MODERATE" ? `<circle cy="${-r * 2}" r="${r * .5}" fill="none" stroke="var(--surface)" stroke-width="1.5"/><path d="M0 ${-r * 2.5}A${r * .5} ${r * .5} 0 0 1 0 ${-r * 1.5}Z" fill="var(--surface)"/>` : mark === "dash" ? `<path d="M${-r * .5} ${-r * 2}H${r * .5}" stroke="var(--surface)" stroke-width="2.5"/>` : `<circle cy="${-r * 2}" r="${(r * .42).toFixed(2)}" fill="var(--surface)"/>`);

function draw(q, pins, kinds, W, H, cls, title) {
  const lat = pins.map((p) => p.lat), lon = pins.map((p) => p.lon), cx = (Math.min(...lon) + Math.max(...lon)) / 2, cy = (Math.min(...lat) + Math.max(...lat)) / 2, kx = Math.cos(cy * Math.PI / 180);
  const s = Math.min((W - (W < 500 ? 60 : 150)) / Math.max(.05, (Math.max(...lon) - Math.min(...lon)) * kx), (H - 70) / Math.max(.05, Math.max(...lat) - Math.min(...lat)));
  const X = (o) => W / 2 + (o - cx) * kx * s, Y = (a) => H / 2 + 8 - (a - cy) * s, M = 20;
  // Borders far outside the picture are cut to their first and last point on each side, which changes nothing inside it.
  const side = ([x, y]) => x < -M ? 1 : x > W + M ? 2 : y < -M ? 3 : y > H + M ? 4 : 0;
  const ground = land().map((ring) => { const xy = ring.map(([a, b]) => [X(a), Y(b)]), at = xy.map(side); if (at[0] && at.every((k) => k === at[0])) return ""; return "M" + xy.filter((_, i) => !(at[i] && at[i] === at[i - 1] && at[i] === at[i + 1])).map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L") + "Z"; }).filter(Boolean);
  const kind = new Map(kinds.flatMap((k) => k.pins.map((p) => [p, k]))), rank = (p) => isShare(q) ? share(p) : ["HIGH", "MODERATE", "LOW"].indexOf(band(p)), r = pins.length > 60 ? 5 : pins.length > 25 && W < 500 ? 6 : 8;
  const order = [...pins].sort((a, b) => rank(a) - rank(b) || b.lat - a.lat), worst = pins.filter((p) => isShare(q) ? share(p) >= 2 : band(p) === "LOW").sort((a, b) => rank(b) - rank(a) || a.name.localeCompare(b.name)).slice(0, 8), names = [], boxes = [];
  for (const p of worst) { const w = p.name.length * 6.3 + 8, x = X(p.lon), y = Y(p.lat);
    for (const [nx, ny] of [[x, y + 13], [x + w / 2 + 11, y - 13], [x - w / 2 - 11, y - 13]]) { const b = [nx - w / 2, ny - 10, nx + w / 2, ny + 3], hit = (o) => b[0] < o[2] && o[0] < b[2] && b[1] < o[3] && o[1] < b[3];
      if (b[0] < 2 || b[1] < 2 || b[2] > W - 2 || b[3] > H - 2 || boxes.some(hit) || pins.some((o) => o !== p && hit([X(o.lon) - 10, Y(o.lat) - 30, X(o.lon) + 10, Y(o.lat)]))) continue; boxes.push(b); names.push(`<text x="${nx.toFixed(1)}" y="${ny.toFixed(1)}" text-anchor="middle">${esc(p.name)}</text>`); break; } }
  return `<svg class="${cls}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}. Map of ${pins.length} health facilit${pins.length === 1 ? "y" : "ies"}. The list under it says the same."><rect width="${W}" height="${H}" fill="var(--surface-sunk)"/>${ground.length ? `<path d="${ground.join("")}" fill="var(--surface-2)" stroke="var(--border-control)" stroke-width=".8"/>` : ""}${order.map((p) => { const k = kind.get(p); return `<g transform="translate(${X(p.lon).toFixed(1)} ${Y(p.lat).toFixed(1)})"><title>${esc(p.name)}: ${esc(k.word.toLowerCase())}</title>${shape(r, k.fill, k.mark)}</g>`; }).join("")}${names.join("")}</svg>`;
}
/** The whole part: the picture for a wide and a narrow page, its key, and the same facts as a list. */
export function mapFigure(s, records) {
  const q = s.query, pins = pinsOf(q, records); if (!pins.length) return `<p class="rd-quiet">Nothing to pin: none of these records has a map position.</p>`;
  const kinds = kindsOf(q, pins), list = [...kinds].sort((a, b) => (a.fill === "--chart-other") - (b.fill === "--chart-other") || (isShare(q) ? kinds.indexOf(b) - kinds.indexOf(a) : kinds.indexOf(a) - kinds.indexOf(b)));
  return `<figure class="rd-map">${draw(q, pins, kinds, 640, 380, "rd-wide", s.title)}${draw(q, pins, kinds, 320, 300, "rd-narrow", s.title)}<ul class="rd-mapkey">${kinds.map((k) => `<li><svg viewBox="-7 -19 14 20" width="14" height="20" aria-hidden="true">${shape(6, k.fill, k.mark)}</svg> ${esc(k.word)}: <b class="num">${k.pins.length}</b></li>`).join("")}</ul>
<figcaption>One pin for each health facility. Outline: Natural Earth.</figcaption><details><summary>Show the health facilities as a list</summary>${list.map((k) => `<p><b>${esc(k.word)}:</b> ${k.pins.map((p) => esc(p.name)).sort((a, b) => a.localeCompare(b)).join(", ")}</p>`).join("")}</details></figure>`;
}
