// A table by district is of no use to somebody whose report holds one district: the file shows it by ward instead, and by health facility where there is one ward
// (services/export/exporter/places.py). Here the same rule, so that Validate finds that table on the page and explains the one that is printed.
import { readFileSync } from "node:fs";
import { join } from "node:path";
const { place_order: ORDER, place_words: WORDS } = JSON.parse(readFileSync(join(import.meta.dirname, "../../../../services/export/config.json"), "utf8")), LABEL = { lga: "LGA or district", ward: "Ward", facility: "Health facility" };
const many = (s) => (/[^aeiou]y$/.test(s) ? `${s.slice(0, -1)}ies` : s.endsWith("s") ? s : `${s}s`), safe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** "Results by district" -> "Results by ward". */
export function retitle(title, from, to) {
  const word = (WORDS[to] ?? [LABEL[to]])[0], one = [...(WORDS[from] ?? []), LABEL[from]], plural = new Set(one.map((x) => many(x).toLowerCase())), names = [...new Set(one.flatMap((x) => [x, many(x)]))].sort((a, b) => b.length - a.length); let n = 0;
  const t = title.replace(new RegExp(`\\b(?:${names.map(safe).join("|")})\\b`, "gi"), (m, at) => { n++; const w = plural.has(m.toLowerCase()) ? many(word) : word; return at === 0 ? w[0].toUpperCase() + w.slice(1) : w; });
  return n ? t : `${title}, by ${word}`;
}
/** The levels a part may be shown at instead, because its report names one place of its own level; none for every other part. */
export function below(s, spec) {
  const q = s.query, i = q?.kind === "breakdown" && (q.limit ?? 12) > 1 ? ORDER.indexOf(q.dimension) : -1; if (i < 0) return [];
  const one = [...(spec.filters ?? []), ...(q.filters ?? [])].some((f) => f.dimension === q.dimension && (f.op ?? "eq") === "eq" && !Array.isArray(f.value)); if (!one) return [];
  const same = (p) => spec.sections.some((o) => o !== s && o.query?.kind === "breakdown" && o.query.dimension === p && o.query.measure === q.measure && o.query.by === q.by); // the report has that table already, so the file leaves this one out
  return ORDER.slice(i + 1).filter((p) => !same(p)).map((dimension) => { const { by, ...rest } = q; return { ...s, title: retitle(s.title, q.dimension, dimension), query: { ...(by === dimension ? rest : q), dimension } }; });
}
/** The parts as the file shows them. `ask(queries)` asks as the person. */
export async function asPrinted(spec, ask) {
  const open = spec.sections.map((s) => below(s, spec)), flat = open.flatMap((l, i) => l.map((s) => ({ i, s }))); if (!flat.length) return spec.sections;
  const got = await ask(flat.map(({ s }) => { const { measures, compute, share, other, sort, sortBy, ...q } = s.query; return { ...q, limit: 3 }; })), out = [...spec.sections];
  flat.forEach(({ i, s }, n) => { const a = got[n], at = a?.ok ? a.columns.findIndex((c) => c.key === s.query.dimension) : -1; if (out[i] === spec.sections[i] && at >= 0 && new Set(a.rows.map((r) => r[at]).filter((x) => x && x !== "(none)")).size > 1) out[i] = s; });
  return out;
}

const DOWN = ["state", "lga", "ward", "facility", "community"];
/** The place a whole report is about: the one every part is limited to. "" when no part names a place, null when the parts differ, so that nothing wrong is said. */
export const areaOf = (spec) => { const at = pathOf(spec); return at && (at.findLast(Boolean) ?? ""); };
/** The same place level by level, with gaps where the report names none. */
function pathOf(spec) {
  const of = (q) => { const at = DOWN.map((d) => (q.filters ?? []).find((f) => f.dimension === d && (f.op ?? "eq") === "eq" && typeof f.value === "string")?.value ?? ""); return at; };
  const all = [...new Set((spec?.sections ?? []).filter((s) => s.query).map((s) => JSON.stringify(of(s.query))))];
  return all.length === 1 ? JSON.parse(all[0]) : null;
}
/** The same for the person looking. Where their own area is smaller than the report's, the figures are their area's, so it is named: also for a report that names no place. */
export const placeFor = (spec, me) => {
  const at = pathOf(spec), code = me?.area?.code; if (!at || !code || code === "*") return areaOf(spec);
  if (spec.sections.some((s) => s.query?.filters?.some((f) => DOWN.includes(f.dimension) && (f.op ?? "eq") !== "eq"))) return null; // a list of places may leave theirs out: then nothing is said
  const own = code.split("|"), inside = at.every((x, i) => !x || x === own[i]) && own.length > at.findLastIndex(Boolean) + 1; return inside ? me.area.label ?? own.at(-1) : areaOf(spec);
};
