/* Where each part lies on the pages of the PDF, worked out from where its heading stands. No looks and no page here, so that it can be tested alone.
   All measures are shares of a page. */
import type { Section, Spec } from "../types";

export type Mark = { page: number; x: number; y: number };
export type Place = Mark & { w: number; h: number; line: number };
export type Made = { id: string; pages: number; ratio: number; marks: Record<string, Mark>; texts?: Record<string, Place[]>; /** Where the print ends on each page. */ ends?: number[]; /** Where the parts end and “How the numbers were worked out” begins. */ end?: Mark | null; /** The box a key number is drawn in, read from the picture of its page. */ cards?: Record<string, Card>; /** Parts whose name the file sets itself, and that name. */ fixed?: Record<string, string> };
export type Card = { x: number; y: number; w: number; h: number };
/** A cut-out of one page. `edge`: only the page's own top or bottom, nothing of the part. */
export type Piece = { page: number; x: number; y: number; w: number; h: number; edge?: "top" | "foot" | "blank" };
export type Lay = { rows: { ids: string[]; left?: Piece; right?: Piece; before: Piece[] }[]; pieces: Record<string, Piece[]>; rest: Piece[] };

/** What lies above and below belongs to the page: its running head and its number. */
export const TOP = 0.052, FOOT = 0.952, SIDE = 0.0762;
const wide = (page: number, y: number, to: number, edge?: Piece["edge"]): Piece => ({ page, x: 0, y, w: 1, h: to - y, ...(edge && { edge }) });

/** The box around a key number: from just left of its title as far as its ground reaches in each direction. Null where it stands on plain white. `ink`: is this dot anything but white? */
export function cardIn(ink: (x: number, y: number) => boolean, w: number, h: number, m: Mark): Card | null {
  const x0 = Math.round((m.x - 0.006) * w), y0 = Math.round((m.y + 0.003) * h); if (x0 < 0 || !ink(x0, y0)) return null;
  const go = (x: number, y: number, dx: number, dy: number) => { let gap = 0, n = 0; while (gap < 3) { n++; const a = x + dx * n, b = y + dy * n; if (a < 0 || b < 0 || a >= w || b >= h) break; gap = ink(a, b) ? 0 : gap + 1; } return n - gap; };
  const top = y0 - go(x0, y0, 0, -1), foot = y0 + go(x0, y0, 0, 1), row = top + Math.max(3, Math.round(h * 0.003)), left = x0 - go(x0, row, -1, 0), right = x0 + go(x0, row, 1, 0);
  return foot - top < h * 0.04 || foot - top > h * 0.3 || right - left < w * 0.05 ? null : { x: left / w, y: top / h, w: (right - left) / w, h: (foot - top) / h };
}

/** The parts that can be seen, in the order of the pages. Key numbers side by side share a row. */
export function layOut(spec: Spec, m: Made): Lay {
  const isTile = new Map(spec.sections.map((s) => [s.id, s.show === "kpi" && !(m.cards && m.marks[s.id] && !m.cards[s.id])])) /* a key number of several measures has a heading and a table, and the whole width */, all = spec.sections.filter((s) => m.marks[s.id]).map((s) => { const k = m.marks[s.id]!; return { id: s.id, page: k.page, x: k.x, y: Math.max(TOP, k.y - (s.show === "kpi" ? 0.009 : 0.005)), top: k.y }; }).sort((a, b) => a.page - b.page || (Math.abs(a.top - b.top) < 0.008 ? a.x - b.x : a.top - b.top));
  const rows: { page: number; y: number; l: typeof all }[] = [];
  for (const p of all) { const r = rows.at(-1); if (r && r.page === p.page && Math.abs(r.l[0]!.top - p.top) < 0.008) { r.l.push(p); r.y = Math.min(r.y, p.y); } else rows.push({ page: p.page, y: p.y, l: [p] }); }
  // Key numbers in boxes: their row ends with the boxes, and what follows, such as the contents, is no part's.
  const boxes = (r: (typeof rows)[number]) => { const l = r.l.map((p) => (isTile.get(p.id) ? m.cards?.[p.id] : undefined)); return l.every((c) => !!c) ? (l as Card[]) : null; };
  for (const r of rows) { const b = boxes(r); if (b) r.y = Math.max(TOP, Math.min(...b.map((c) => c.y)) - 0.003); }
  // Boxes that begin at one height are one row, however their titles stand in them: a row without height would have no piece.
  for (let i = rows.length - 2; i >= 0; i--) { const r = rows[i]!, n = rows[i + 1]!; if (r.page === n.page && Math.abs(n.y - r.y) < 0.004) rows.splice(i, 2, { page: r.page, y: Math.min(r.y, n.y), l: [...r.l, ...n.l].sort((a, b) => a.x - b.x) }); }
  const last = { page: m.end?.page ?? m.pages, y: m.end ? Math.max(TOP, m.end.y - 0.005) : FOOT }, cols = [...new Set(all.filter((p) => isTile.get(p.id)).map((p) => Math.round(p.x * 200) / 200))].sort((a, b) => a - b), pad = Math.min(0.04, Math.max(0.004, (cols[0] ?? 0.106) - SIDE));
  const out: Lay = { rows: [], pieces: {}, rest: [] }; let carried: Piece[] = [];
  /** From one place to another, over as many pages as lie between; the edges of the pages in between come along. */
  const span = (a: { page: number; y: number }, b: { page: number; y: number }): Piece[] => {
    const l: Piece[] = [], put = (p: Piece) => { if (p.h > 0.0005) l.push(p); };
    for (let n = a.page; n <= b.page; n++) { if (n > a.page) put(wide(n, 0, TOP, "top")); const y = n === a.page ? a.y : TOP, z = n === b.page ? b.y : FOOT, e = Math.min(z, Math.max(y, (m.ends?.[n - 1] ?? 1) + 0.006)); put(wide(n, y, e, n > a.page && z - y < 0.012 ? "top" : undefined)); if (z - e > 0.012) put(wide(n, e, z, "blank")); else if (z > e && l.length) l.at(-1)!.h = z - l.at(-1)!.y; if (n < b.page) put(wide(n, FOOT, 1, "foot")); }
    return l;
  };
  if (!rows.length) { out.rest = span({ page: 1, y: 0 }, { page: m.pages, y: 1 }); return out; }
  rows.forEach((r, i) => {
    const next = rows[i + 1] ?? last, l = span(r, next.page < r.page ? { page: r.page, y: FOOT } : next), before = i ? [] : span({ page: 1, y: 0 }, r);
    if (!l.length) l.push(wide(r.page, r.y, r.y + 0.004)); // whatever the places say, the pages are drawn
    // What is left when the next one begins at the head of a page is only the edges between two pages: they belong to nobody.
    const tail: Piece[] = []; while (l.length > 1 && l.at(-1)!.edge) tail.unshift(l.pop()!);
    out.rows.push({ ids: r.l.map((p) => p.id), before: [...(i ? carried : []), ...before] }); carried = tail;
    const row = out.rows.at(-1)!, box = boxes(r), tiles = !!box || r.l.length > 1 || (isTile.get(r.l[0]!.id) && l.length === 1);
    if (!tiles) { out.pieces[r.l[0]!.id] = l; return; }
    if (box) {
      const f = l[0]!, foot = Math.max(...box.map((c) => c.y + c.h)) + 0.003, more = f.y + f.h - foot, h = more > 0.004 ? foot - f.y : f.h, cut = (k: number) => (k ? (box[k - 1]!.x + box[k - 1]!.w + box[k]!.x) / 2 : box[0]!.x - 0.004), end = box.at(-1)!.x + box.at(-1)!.w + 0.004;
      r.l.forEach((p, k) => { const x = cut(k); out.pieces[p.id] = [{ ...f, h, x, w: (k + 1 < box.length ? cut(k + 1) : end) - x }]; }); row.left = { ...f, h, x: 0, w: cut(0) }; row.right = { ...f, h, x: end, w: 1 - end };
      carried = [...(more > 0.004 ? [{ ...f, y: foot, h: more }] : []), ...l.slice(1), ...tail]; return;
    }
    const from = (p: (typeof all)[number]) => Math.max(0, p.x - pad), to = (p: (typeof all)[number], k: number) => (r.l[k + 1] ? from(r.l[k + 1]!) : (cols.find((c) => c > p.x + 0.05) ?? 1 - SIDE + pad) - pad), first = l[0]!;
    r.l.forEach((p, k) => { out.pieces[p.id] = [{ ...first, x: from(p), w: to(p, k) - from(p) }]; });
    const a = from(r.l[0]!), z = to(r.l.at(-1)!, r.l.length - 1); row.left = { ...first, x: 0, w: a }; row.right = { ...first, x: z, w: 1 - z };
  });
  out.rest = [...carried, ...span(last, { page: m.pages, y: 1 })]; return out;
}

/** The parts somebody can see: what the file left out, because it has nothing to show, stays out while a newer one is made. A new part counts as seen. */
export const onPage = (spec: Spec, lay: Lay, was?: Spec): Section[] => { const old = new Set(was?.sections.map((s) => s.id)); return spec.sections.filter((s) => lay.pieces[s.id] || !old.has(s.id)); };
/** The rows as they are wanted now, while the file is still being made: the same cut-outs in the new order, key numbers three to a row. */
export function rowsNow(spec: Spec, lay: Lay, was?: Spec): string[][] {
  const rows: string[][] = [], tile = (s: Section) => (lay.pieces[s.id] ? lay.pieces[s.id]![0]!.w < 0.9 : s.show === "kpi"); let open = false;
  for (const s of onPage(spec, lay, was)) { if (tile(s)) { if (open && rows.at(-1)!.length < 3) rows.at(-1)!.push(s.id); else rows.push([s.id]); open = true; } else { rows.push([s.id]); open = false; } }
  return rows;
}
/** Texts in shares of a cut-out instead of the page; only those that lie in it. */
export function inPiece(texts: Record<string, Place[]>, p: Piece): Record<string, Place[]> {
  const out: Record<string, Place[]> = {};
  for (const [at, l] of Object.entries(texts)) { const here = l.filter((t) => t.page === p.page && t.y + t.h / 2 >= p.y && t.y + t.h / 2 < p.y + p.h && t.x + 0.002 >= p.x && t.x < p.x + p.w); if (here.length) out[at] = here.map((t) => ({ page: 1, x: (t.x - p.x) / p.w, y: (t.y - p.y) / p.h, w: t.w / p.w, h: t.h / p.h, line: t.line / p.h })); }
  return out;
}
