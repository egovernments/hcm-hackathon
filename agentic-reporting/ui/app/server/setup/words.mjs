// Texts changed on the preview: where each one stands on the pages, and what may be saved. The rules for a text are the sharing service's own.
import { onDates, textsOf, wrongIn } from "../../../../services/share/said.mjs";

const plain = (t) => String(t ?? "").replace(/&(amp|lt|gt|quot|#39|apos);/g, (_, k) => ({ amp: "&", lt: "<", gt: ">", quot: '"' })[k] ?? "'").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const round = (n) => Math.round(n * 1e4) / 1e4;

/** The words of every page, from `pdftotext -bbox-layout`, as one line of letters with the word each letter belongs to. */
function pagesOf(html) {
  return html.split("<page ").slice(1).map((pg) => {
    const [, W, H] = /width="([\d.]+)" height="([\d.]+)"/.exec(pg) ?? [], words = []; let all = ""; const at = [];
    for (const [, x, y, x2, y2, t] of pg.matchAll(/<word xMin="([-\d.]+)" yMin="([-\d.]+)" xMax="([-\d.]+)" yMax="([-\d.]+)">([^<]*)<\/word>/g)) {
      const s = plain(t); if (!s) continue; words.push({ x: x / W, y: y / H, x2: x2 / W, y2: y2 / H }); for (let i = 0; i < s.length; i++) at.push(words.length - 1); all += s;
    }
    return { words, all, at };
  });
}
/** Every place where these letters stand on a page, from the start of a word to the end of one. */
function* found(p, t) {
  for (let i = p.all.indexOf(t); i >= 0; i = p.all.indexOf(t, i + 1)) {
    const a = p.at[i], b = p.at[i + t.length - 1]; if ((i && p.at[i - 1] === a) || p.at[i + t.length] === b) continue;
    const l = p.words.slice(a, b + 1), x = Math.min(...l.map((w) => w.x)), y = Math.min(...l.map((w) => w.y)), x2 = Math.max(...l.map((w) => w.x2)), y2 = Math.max(...l.map((w) => w.y2)), tall = l.map((w) => w.y2 - w.y).sort((m, n) => m - n)[l.length >> 1];
    yield { x: round(x), y: round(y), w: round(x2 - x), h: round(y2 - y), line: round(tall) };
  }
}
/**
 * { "title": [{ page, x, y, w, h, line }], "s1.note": [...] } in shares of the page; line is the height of one line. A text over two pages has two
 * places. One that can't be found, because the file shortens or leaves it out, is missing here, and the page lists it below the preview instead.
 * marks: where each part's heading stands (explain.mjs), which already tells the heading from the same words in the contents.
 */
export function placesOf(html, spec, marks) {
  const pages = pagesOf(html), out = {}, taken = new Set(), key = (n, b) => `${n}|${b.x}|${b.y}`;
  const first = (t, from) => { for (let n = from?.page ?? 1; n <= pages.length; n++) for (const b of found(pages[n - 1], t)) if ((n > (from?.page ?? 0) || b.y >= from.y - 0.002) && !taken.has(key(n, b))) return { page: n, ...b }; return null; };
  /** The end of one page and the start of the next. The longest piece that fits at the end of a page counts; anything under 12 letters could be chance. */
  const over = (t, from) => {
    for (let n = from.page; n < pages.length; n++) for (let k = t.length - 1; k >= 12; k--) { const [a] = [...found(pages[n - 1], t.slice(0, k))].filter((b) => n > from.page || b.y >= from.y - 0.002).slice(-1); if (!a) continue; const [b] = found(pages[n], t.slice(k)); if (b) return [{ page: n, ...a }, { page: n + 1, ...b }]; break; }
    return null;
  };
  for (const k of ["title", "subtitle"]) { const t = plain(spec[k]), b = t && pages[0] ? [...found(pages[0], t)][0] : null; if (b) { out[k] = [{ page: 1, ...b }]; taken.add(key(1, b)); } }
  for (const s of spec.sections) {
    const m = marks[s.id], t = plain(s.title); let head = null;
    if (m && t) { const near = [...found(pages[m.page - 1], t)].map((b) => [Math.abs(b.y - m.y) + Math.abs(b.x - m.x) / 4, b]).sort((a, b) => a[0] - b[0])[0]; if (near && near[0] < 0.03) { head = { page: m.page, ...near[1] }; out[`${s.id}.title`] = [head]; taken.add(key(m.page, near[1])); } }
    for (const f of ["note", "text"]) { const w = plain(s[f]); if (w.length < 2 || (f === "text" && s.show !== "text")) continue; const from = head ?? m; if (!from) continue; const b = first(w, from), l = b ? [b] : over(w, from); if (l) { out[`${s.id}.${f}`] = l; taken.add(key(l[0].page, l[0])); } }
  }
  return out;
}
/** Why the changed texts of this report can't be saved, or null. Only what differs from the version before counts: what was fine stays fine. */
export function cantSave(spec, before) {
  const old = new Map(textsOf(before).map(([k, o, f]) => [k, onDates(o[f] ?? "")])), name = (k) => (k.includes(".") ? `“${String(spec.sections.find((s) => k.startsWith(`${s.id}.`))?.title ?? "").slice(0, 60)}”: ` : "");
  for (const [k, o, f] of textsOf(spec)) { const now = o[f] ?? ""; if (typeof now !== "string") return "A text must be text."; if (f === "said" || onDates(now) === (old.get(k) ?? "")) continue; const why = wrongIn(spec, o === spec ? null : o, f, now); if (why) return name(k) + why; }
  return null;
}
