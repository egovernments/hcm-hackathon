// One value beside a target: the rule itself, for the reading page, the Validate step (both through server/onevalue.mjs) and the editor's page (counted.ts).
// A share of the target counts only facilities that have one, so the count beside it, or beside the target, is that same count under its own name; what was done
// where there is no target stands by itself. A count that stands alone still counts everybody. The files' own rule is services/export/exporter/onevalue.py;
// test/onevalue.test.mjs puts every ready-made report through both and fails when they part.
const HALF = "_in_coverage", REST = "_without_target", COUNTS = ["records", "facility_records"];
const BOTH = "Everyone treated, also where there is no target. The percentage leaves those places out."; // the catalogue's note under the count of everybody
const measures = (q) => [q.measure, ...(q.measures ?? [])].filter((m) => typeof m === "string");

/** The whole count -> the count with a target, the count without one, and what it stands beside. `has`: the measures this person is given. The formulas are services/export/config.json's. */
export function pairs(has, { definitions, small_counts: { twins } }) {
  const out = new Map();
  for (const [share, d] of Object.entries(definitions)) {
    const [half, target, more] = typeof d === "string" ? d.split("/").map((x) => x.trim()) : []; if (!target || more || !half.endsWith(HALF) || ![share, half, target].every((k) => has.has(k))) continue;
    const whole = twins[half] ?? half.replace(HALF, ""), rest = half.replace(HALF, REST); if (!has.has(whole) || !has.has(rest) || COUNTS.includes(whole)) continue;
    if (!out.has(whole)) out.set(whole, { half, rest, beside: new Set() }); out.get(whole).beside.add(share).add(target);
  }
  return out;
}
const fits = (s) => ["value", "breakdown", "series"].includes(s.query?.kind) && !s.query.compute && !s.data, one = (s) => s.query.kind === "value";
const singles = (l) => new Set(l.filter((s) => fits(s) && one(s)).flatMap((s) => measures(s.query))); // single figures are read as one block
const hits = (l, whole, beside, single) => l.filter((s) => fits(s) && measures(s.query).includes(whole) && (one(s) ? [...single] : measures(s.query)).some((k) => beside.has(k)));
/** The name the file gives this part itself, because it is a single count beside a target. Null when it keeps its own title. */
export const nameBeside = (s, given, has, label, formulas) => { for (const [whole, p] of pairs(has, formulas)) if (fits(s) && one(s) && s.query.measure === whole && hits(given, whole, p.beside, singles(given)).includes(s)) return label(p.half); return null; };
/** The counts without a target that must be known before `counted` can say whether they get a column of their own. */
export const needed = (given, has, formulas) => [...pairs(has, formulas)].filter(([whole, p]) => hits(given, whole, p.beside, singles(given)).length).map(([, p]) => p.rest);
/** The parts of a report with the right count in each question. `some(rest)`: how many that is for the whole report, or null when it was refused: then nothing changes.
    `most`: how many measures a question may have beside the first; the extra column is left out where it would be one too many. */
export function counted(given, { has, label, some, formulas, most = Infinity }) {
  const out = [...given], single = singles(out);
  for (const [whole, { half, rest, beside }] of pairs(has, formulas)) {
    const hit = hits(out, whole, beside, single), n = hit.length ? some(rest) : null; if (n === null) continue;
    for (const s of hit) {
      const i = out.indexOf(s), q = s.query, measure = q.measure === whole ? half : q.measure, more = (q.measures ?? []).map((m) => m === whole ? half : m);
      if (n && !one(s) && !more.includes(rest) && more.length < most) more.splice(more.indexOf(half) + 1, 0, rest);
      out[i] = { ...s, query: { ...q, measure, ...(more.length ? { measures: [...new Set(more)].filter((m) => m !== measure) } : {}) } };
      if (!one(s) || q.measure !== whole) continue;
      Object.assign(out[i], { title: label(half), note: (s.note ?? "").replace(BOTH, "").trim() });
      if (n && !single.has(rest)) { const { note: _note, ...bare } = s; out.splice(i + 1, 0, { ...bare, id: `${s.id ?? i}-${rest}`, title: label(rest), query: { ...q, measure: rest }, added: true }); single.add(rest); }
    }
  }
  return out;
}
