// One value beside a target, on the page as in the files. A share of the target counts only facilities that have one, so the count beside it, or beside the target,
// is that same count under its own name; what was done where there is no target stands by itself. A count that stands alone still counts everybody.
// The rule is the files' own (services/export/exporter/onevalue.py), and both read the pairs from the same formulas in services/export/config.json.
// test/onevalue.test.mjs puts every ready-made report through both and fails when they part.
import { readFileSync } from "node:fs";

const HALF = "_in_coverage", REST = "_without_target", COUNTS = ["records", "facility_records"];
const BOTH = "Everyone treated, also where there is no target. The percentage leaves those places out."; // the catalogue's note under the count of everybody
const FORMULAS = JSON.parse(readFileSync(new URL("../../../services/export/config.json", import.meta.url), "utf8")); // at the start: without it the app must not run and quietly show the other count
const measures = (q) => [q.measure, ...(q.measures ?? [])].filter((m) => typeof m === "string");

/** The whole count -> the count with a target, the count without one, and what it stands beside. `has`: the measures this person is given. */
export function pairs(has, { definitions, small_counts: { twins } } = FORMULAS) {
  const out = new Map();
  for (const [share, d] of Object.entries(definitions)) {
    const [half, target, more] = typeof d === "string" ? d.split("/").map((x) => x.trim()) : []; if (!target || more || !half.endsWith(HALF) || ![share, half, target].every((k) => has.has(k))) continue;
    const whole = twins[half] ?? half.replace(HALF, ""), rest = half.replace(HALF, REST); if (!has.has(whole) || !has.has(rest) || COUNTS.includes(whole)) continue;
    if (!out.has(whole)) out.set(whole, { half, rest, beside: new Set() }); out.get(whole).beside.add(share).add(target);
  }
  return out;
}
/** The parts of a report with the right count in each question. `ask` gives one figure for the whole report, or null when it is refused. A report for partners keeps the count that the data service gives it. */
export async function oneValue(given, { has, label, partner, ask }) {
  const out = [...given]; if (partner) return out;
  const fits = (s) => ["value", "breakdown", "series"].includes(s.query?.kind) && !s.query.compute && !s.data, one = (s) => s.query.kind === "value";
  const single = new Set(out.filter((s) => fits(s) && one(s)).flatMap((s) => measures(s.query))); // single figures are read as one block
  for (const [whole, { half, rest, beside }] of pairs(has)) {
    const hit = out.filter((s) => fits(s) && measures(s.query).includes(whole) && (one(s) ? [...single] : measures(s.query)).some((k) => beside.has(k))); if (!hit.length) continue;
    const some = await ask(rest); if (some === null) continue;
    for (const s of hit) {
      const i = out.indexOf(s), q = s.query, measure = q.measure === whole ? half : q.measure, more = (q.measures ?? []).map((m) => m === whole ? half : m);
      if (some && !one(s) && !more.includes(rest)) more.splice(more.indexOf(half) + 1, 0, rest);
      out[i] = { ...s, query: { ...q, measure, ...(more.length ? { measures: [...new Set(more)].filter((m) => m !== measure) } : {}) } };
      if (!one(s) || q.measure !== whole) continue;
      Object.assign(out[i], { title: label(half), note: (s.note ?? "").replace(BOTH, "").trim() });
      if (some && !single.has(rest)) { const { note: _note, ...bare } = s; out.splice(i + 1, 0, { ...bare, id: `${s.id ?? i}-${rest}`, title: label(rest), query: { ...q, measure: rest }, added: true }); single.add(rest); }
    }
  }
  return out;
}
