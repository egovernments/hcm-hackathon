// The pages of one PDF as pictures. The first page is made by itself, so that it can be shown while the others are still being made.
import { join } from "node:path";
/** At most `n` at once; the others wait their turn. */
export function atOnce(n) { let busy = 0; const queue = []; return async (f) => { if (busy >= n) await new Promise((r) => queue.push(r)); else busy++; try { return await f(); } finally { const next = queue.shift(); if (next) next(); else busy--; } }; }
/** Which pages are made together: the first alone, the rest in two halves. */
export function batches(pages) { const l = [[1, 1]], mid = 1 + Math.ceil((pages - 1) / 2); if (pages > 1) l.push([2, mid]); if (pages > mid) l.push([mid + 1, pages]); return l; }
const turn = atOnce(4);
/** `run` starts pdftoppm. As JPEG: twelve pages take 0.6 seconds, as PNG 3.8, and at this size nobody can tell them apart. */
export function picturesOf({ file, dir }, run, wait = turn) {
  const made = new Map(), make = (from, to) => { const k = `${from}-${to}`; let p = made.get(k); if (!p) { p = wait(() => run("pdftoppm", ["-r", "130", "-jpeg", "-jpegopt", "quality=92", "-f", String(from), "-l", String(to), file, join(dir, "p")])); p.catch(() => made.delete(k)); made.set(k, p); } return p; };
  return {
    first: () => make(1, 1),
    rest: (pages) => Promise.all(batches(pages).map(([a, b]) => make(a, b))),
    /** Waits for this page only, and says where it lies. */
    page: async (n, pages) => { const [a, b] = batches(pages).find(([x, y]) => n >= x && n <= y); await make(a, b); return join(dir, `p-${String(n).padStart(String(pages).length, "0")}.jpg`); },
  };
}
