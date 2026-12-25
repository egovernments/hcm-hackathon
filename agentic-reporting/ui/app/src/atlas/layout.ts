// Draws the catalogue as a political map: every group is a country, every thing a town.
// Deterministic, so the map looks the same each time, and grows when the catalogue does.
import { Delaunay } from "d3-delaunay";
import type { Entity, Link } from "./model";

export type Town = { key: string; x: number; y: number; w: number; /** No room inside its own country: the name shows on hover and in the list. */ mute?: boolean };
export type Country = { group: string; index: number; fill: string; coast: string; border: string; x: number; y: number };
export type Geo = { w: number; h: number; towns: Record<string, Town>; countries: Country[]; coast: string; neighbours: [string, string][] };
type Rect = { x: number; y: number; w: number; h: number };

const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
const rng = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

/** Splits a rectangle between groups in proportion to size, cutting the longer side. */
function carve(items: { g: string; n: number }[], r: Rect, out: Record<string, Rect>) {
  if (items.length === 1) { out[items[0].g] = r; return; }
  const total = items.reduce((s, i) => s + i.n, 0);
  let best = 1, gap = Infinity, sum = 0;
  for (let i = 0; i < items.length - 1; i++) { sum += items[i].n; const d = Math.abs(sum - total / 2); if (d < gap) { gap = d; best = i + 1; } }
  const f = items.slice(0, best).reduce((s, i) => s + i.n, 0) / total;
  if (r.w * 0.8 > r.h) { carve(items.slice(0, best), { ...r, w: r.w * f }, out); carve(items.slice(best), { ...r, x: r.x + r.w * f, w: r.w * (1 - f) }, out); }
  else { carve(items.slice(0, best), { ...r, h: r.h * f }, out); carve(items.slice(best), { ...r, y: r.y + r.h * f, h: r.h * (1 - f) }, out); }
}

export function layout(all: Entity[], links: Link[], names: string[], width: number, minHeight: number, small = false): Geo {
  const m = { entities: all, links: links.filter((l) => all.some((e) => e.key === l.from) && all.some((e) => e.key === l.to)), groups: names };
  const phone = width < 560, n = m.entities.length, pad = phone ? 10 : 34, HEAD = small ? 46 : phone ? 40 : 44;
  const w = width, h = Math.max(minHeight, Math.ceil((n * (small ? (phone ? 17500 : 14500) : phone ? 36000 : 28000)) / (w - pad * 2)) + pad * 2);
  const groups = m.groups.map((g) => ({ g, n: m.entities.filter((e) => e.group === g).length + 0.35, es: m.entities.filter((e) => e.group === g).map((e) => e.key) }));
  const area: Rect = { x: pad, y: pad, w: w - pad * 2, h: h - pad * 2 };

  // Try many arrangements and keep the one with the shortest roads and roomiest towns.
  const rand = rng(hash(m.entities.map((e) => e.key).join()));
  type Plan = { score: number; pos: Record<string, { x: number; y: number; w: number }>; rects: Record<string, Rect> }; const good: Plan[] = [];
  const shuffle = <T,>(a: T[]) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
  for (let t = 0; t < (small ? 40 : 1400); t++) {
    const order = t ? shuffle(groups) : groups, rects: Record<string, Rect> = {};
    carve(order, area, rects);
    const pos: Record<string, { x: number; y: number; w: number }> = {}; let score = 0;
    for (const g of order) {
      const r = rects[g.g], es = t ? shuffle(g.es) : g.es, inner = { ...r, y: r.y + HEAD, h: r.h - HEAD };
      let cols = 1, fit = Infinity;
      for (let c = 1; c <= es.length; c++) { const cw = inner.w / c, ch = inner.h / Math.ceil(es.length / c), bad = Math.max(0, (small ? 124 : 150) - cw) * 6 + Math.max(0, (small ? 88 : 122) - ch) * 22 + Math.abs(Math.log(cw / ch / 1.35)) * 40; if (bad < fit) { fit = bad; cols = c; } }
      score += fit * 9;
      const rows = Math.ceil(es.length / cols);
      es.forEach((k, i) => {
        const row = Math.floor(i / cols), inRow = row === rows - 1 ? es.length - row * cols : cols, cw = inner.w / inRow, ch = inner.h / rows;
        const j = rng(hash(k)), room = Math.max(0, cw - (small ? 130 : 150));
        pos[k] = { x: inner.x + cw * (i % cols + .5) + (j() - .5) * Math.min(46, room * .5), y: inner.y + ch * (row + (small ? .45 : .5)) - (small ? 0 : 24) + (j() - .5) * Math.min(26, Math.max(0, ch - 110) * .5), w: cw };
      });
    }
    for (const l of m.links) {
      const a = pos[l.from], b = pos[l.to], len = Math.hypot(a.x - b.x, a.y - b.y); score += len;
      for (const k in pos) if (k !== l.from && k !== l.to) { // a road through someone else's town reads as a false link
        const p = pos[k], u = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (len * len || 1)));
        const d = Math.hypot(a.x + u * (b.x - a.x) - p.x, (a.y + u * (b.y - a.y) - p.y) * 1.3); if (d < 62) score += (62 - d) * 9;
      }
    }
    if (good.length < 60 || score < good.at(-1)!.score) { good.push({ score, pos, rects }); good.sort((a, b) => a.score - b.score); if (good.length > 60) good.pop(); }
  }
  // Of the good ones, the first where every name fits inside its own country, or else the one that leaves the fewest out.
  let kept: ReturnType<typeof settle> | null = null;
  for (const plan of small ? good.slice(0, 1) : good) { const x = settle(plan); if (!kept || x.mute.size < kept.mute.size) kept = x; if (!kept.mute.size) break; }
  const { pos, rects, mute, keys, land, vor, g } = kept!;

  function settle({ pos: before, rects }: Plan) {
  const pos: Plan["pos"] = Object.fromEntries(Object.entries(before).map(([k, p]) => [k, { ...p }]));

  // Cells around towns, with a ring of sea outside.
  const keys = Object.keys(pos), pts: [number, number][] = [], owner: string[] = [], groupOf = Object.fromEntries(m.entities.map((e) => [e.key, e.group]));
  for (const k of keys) { // three points per town make fuller, less regular countries
    const p = pos[k], s = Math.min(62, p.w * .3);
    for (const [dx, dy] of small ? [[0, 12]] : [[0, 40], [-s, 14], [s, 14]]) { pts.push([p.x + dx, p.y + dy]); owner.push(k); }
  }
  for (const g of groups) { const r = rects[g.g], c = Math.max(1, Math.round(r.w / 110)); for (let i = 0; i < c; i++) { pts.push([r.x + r.w * (i + .5) / c, r.y + HEAD * .5]); owner.push("#" + g.g); } }
  const land = pts.length, sea = rng(7), out = phone ? 14 : 34, step = 58;
  for (let x = -step; x <= w + step; x += step) for (const y of [-out - sea() * 16, h + out + sea() * 16]) { pts.push([x + sea() * 20, y]); owner.push("~"); }
  for (let y = 0; y <= h; y += step) for (const x of [-out - sea() * 16, w + out + sea() * 16]) { pts.push([x, y + sea() * 20]); owner.push("~"); }
  const vor = Delaunay.from(pts).voronoi([-400, -400, w + 400, h + 400]);
  const g = (i: number) => (i >= land ? "~" : owner[i][0] === "#" ? owner[i].slice(1) : groupOf[owner[i]]);

  // A name stays inside its own country. Each town takes the widest box, nearest to its place, whose edge lies wholly on its own ground.
  const lines = (label: string, w: number) => { let n = 1, at = 0; for (const word of label.split(" ")) { const l = word.length * 9; if (at && at + 5 + l > w) { n++; at = l; } else at += (at ? 5 : 0) + l; if (l > w) return 9; } return n; };
  const own = (x: number, y: number, group: string) => x > 4 && x < w - 4 && y > 4 && y < h - 4 && g(vor.delaunay.find(x, y)) === group;
  const mute = new Set<string>(), boxes: { x: number; y: number; w: number; h: number }[] = groups.map(({ g }) => ({ x: rects[g].x + rects[g].w / 2, y: rects[g].y + (phone ? 26 : 28), w: g.length * (phone ? 13 : 17), h: 24 })); // the countries' own names come first
  if (!small) for (const e of m.entities) {
    const p = pos[e.key]; let done = false; const tries: { x: number; y: number; w: number; cost: number }[] = [];
    for (const bw of [176, 150, 128, 110, 94]) if (bw <= Math.max(94, p.w)) for (const dx of [0, -12, 12, -26, 26, -42, 42, -60, 60]) for (const dy of [0, -12, 12, -26, 26, -42, 42]) tries.push({ x: p.x + dx, y: p.y + dy, w: bw, cost: Math.abs(dx) + Math.abs(dy) * 1.2 + lines(e.label, bw) * 14 });
    for (const t of tries.sort((a, b) => a.cost - b.cost)) {
      const n = lines(e.label, t.w); if (n > 3) continue;
      const need = Math.min(t.w, Math.max(...e.label.split(" ").map((x) => x.length * 9), n === 1 ? e.label.length * 9 : t.w)), hw = need / 2 + 8, top = t.y - 24, bottom = t.y + 20 + n * 20 + 24;
      let ok = !boxes.some((b) => Math.abs(b.x - t.x) < (b.w + need) / 2 + 8 && Math.abs(b.y - (top + bottom) / 2) < (b.h + bottom - top) / 2 + 2);
      for (let i = 0; ok && i <= 6; i++) { const x = t.x - hw + (hw * 2 * i) / 6; ok = own(x, bottom, e.group) && (i < 2 || i > 4 || own(x, top, e.group)); }
      for (let i = 1; ok && i <= 4; i++) { const y = t.y + 14 + ((bottom - t.y - 14) * i) / 4; ok = own(t.x - hw, y, e.group) && own(t.x + hw, y, e.group); }
      if (ok) { p.x = t.x; p.y = t.y; p.w = t.w + 8; boxes.push({ x: t.x, y: (top + bottom) / 2, w: need, h: bottom - top }); done = true; break; }
    }
    if (!done) mute.add(e.key);
  }

  return { pos, rects, mute, keys, land, vor, g };
  }

  type E = { a: [number, number]; b: [number, number]; cells: number[] };
  const edges = new Map<string, E>(), id = (p: number[]) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`;
  for (let i = 0; i < land; i++) {
    const poly = vor.cellPolygon(i); if (!poly) continue;
    for (let j = 0; j < poly.length - 1; j++) {
      const a = poly[j] as [number, number], b = poly[j + 1] as [number, number], ka = id(a), kb = id(b); if (ka === kb) continue;
      const k = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`, e = edges.get(k) ?? { a, b, cells: [] }; e.cells.push(i); edges.set(k, e);
    }
  }
  const wiggle = (a: number[], b: number[], rough: number): number[][] => {
    const flip = id(a) > id(b), [p, q] = flip ? [b, a] : [a, b], r = rng(hash(id(p) + id(q)));
    const cut = (u: number[], v: number[], d: number): number[][] => { const l = Math.hypot(v[0] - u[0], v[1] - u[1]); if (l < 9 || d > 5) return [u]; const o = (r() - .5) * l * rough, mid = [(u[0] + v[0]) / 2 - (v[1] - u[1]) / l * o, (u[1] + v[1]) / 2 + (v[0] - u[0]) / l * o]; return [...cut(u, mid, d + 1), ...cut(mid, v, d + 1)]; };
    const line = [...cut(p, q, 0), q]; return flip ? line.reverse() : line;
  };
  const str = (l: number[][]) => l.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join("L");
  const near = (e: E) => { const other = e.cells.length > 1 ? g(e.cells[1]) : "~"; return [g(e.cells[0]), other]; };
  const rough = (e: E) => { const [a, b] = near(e); return b === "~" ? .42 : a === b ? 0 : .26; };
  const shape = (i: number) => {
    const poly = vor.cellPolygon(i); if (!poly) return "";
    const pts: number[][] = [];
    for (let j = 0; j < poly.length - 1; j++) { const a = poly[j], b = poly[j + 1], ka = id(a), kb = id(b); if (ka === kb) continue; const e = edges.get(ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`)!; pts.push(...wiggle(a, b, rough(e)).slice(0, -1)); }
    return `M${str(pts)}Z`;
  };
  let coast = ""; const border: Record<string, string> = {}, shore: Record<string, string> = {};
  for (const e of edges.values()) {
    const [a, b] = near(e); if (a === b) continue;
    const d = `M${str(wiggle(e.a, e.b, rough(e)))}`;
    if (b === "~") { coast += d; shore[a] = (shore[a] ?? "") + d; } else { border[a] = (border[a] ?? "") + d; }
  }
  const cells = Array.from({ length: land }, (_, i) => shape(i));
  return {
    w, h, coast, neighbours: [...edges.values()].map(near).filter(([a, b]) => a !== b && b !== "~") as [string, string][],
    towns: Object.fromEntries(keys.map((k) => [k, { key: k, x: pos[k].x, y: pos[k].y, w: Math.min(pos[k].w - 8, 190), mute: mute.has(k) }])),
    countries: groups.map((x) => ({ group: x.g, index: m.groups.indexOf(x.g), fill: cells.filter((_, i) => g(i) === x.g).join(""), coast: shore[x.g] ?? "", border: border[x.g] ?? "", x: rects[x.g].x + rects[x.g].w / 2, y: rects[x.g].y + (phone ? 26 : 28) })),
  };
}
export const road = (a: Town, b: Town) => { const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, dx = b.x - a.x, dy = b.y - a.y, bend = (hash(a.key + b.key) % 2 ? 1 : -1) * .09; const cx = mx - dy * bend, cy = my + dx * bend; return { d: `M${a.x} ${a.y}Q${cx} ${cy} ${b.x} ${b.y}`, x: (mx + cx) / 2, y: (my + cy) / 2 }; };
