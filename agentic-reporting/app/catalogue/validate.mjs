// Checks catalogue.json: shape, links and keys, plain language, and that everything marked "now" really runs.
//   node validate.mjs            exit 1 on any error
//   LENS_URL=… node validate.mjs another data API
import { readFileSync } from "node:fs";
import { base, getPack, placeProblems, pool, run, runFor } from "./lib.mjs";

const file = process.argv[2] ?? new URL("catalogue.json", import.meta.url).pathname;
const c = JSON.parse(readFileSync(file, "utf8"));
const errors = [], warnings = [];
const err = (m) => errors.push(m), warn = (m) => warnings.push(m);
const AVAIL = ["now", "needs-hackathon-data", "idea"], SHOW = ["kpi", "bar", "line", "table", "map", "text"], KINDS = ["breakdown", "series", "value", "rows", "points"];
const ROLES = ["national", "state", "district", "supervisor", "partner", "analyst"], CAMPAIGNS = ["SMC", "ITN"];

const isBool = (v) => typeof v === "boolean";
const isStr = (v) => typeof v === "string" && v.trim() !== "";
const want = (o, where, spec) => { for (const [k, test] of Object.entries(spec)) if (!test(o?.[k])) err(`${where}: bad or missing "${k}" (${JSON.stringify(o?.[k])})`); };
const oneOf = (list) => (v) => list.includes(v);
const someOf = (list) => (v) => Array.isArray(v) && v.length > 0 && v.every((x) => list.includes(x));
const unique = (list, what) => { const seen = new Set(); for (const { key } of list) { if (seen.has(key)) err(`${what} "${key}" appears twice`); seen.add(key); } return seen; };

for (const k of ["entities", "links", "measures", "questions", "reports"]) if (!Array.isArray(c[k])) { console.error(`missing list "${k}"`); process.exit(1); }
const entities = unique(c.entities, "entity"), reports = unique(c.reports, "report");
unique(c.measures, "measure");

for (const e of c.entities) {
  const at = `entity ${e.key}`;
  want(e, at, { key: isStr, label: isStr, plain: isStr, grain: isStr, group: isStr, icon: isStr, fields: Array.isArray, availability: oneOf(AVAIL), source: (s) => s && "postgres" in s && "clickhouse" in s });
  if (e.source?.clickhouse && c.data !== "hackathon") err(`${at}: names a ClickHouse table, but we have not seen ClickHouse yet`);
  for (const f of e.fields ?? []) want(f, `${at}, field ${f.key}`, { key: isStr, label: isStr, plain: isStr, type: isStr, sensitive: isBool, partnerSafe: isBool });
  for (const f of e.fields ?? []) if (f.sensitive && f.partnerSafe) err(`${at}, field ${f.key}: sensitive, so it can't be partner-safe`);
  unique(e.fields ?? [], `${at}: field`);
}
for (const l of c.links) {
  const at = `link ${l.from} -> ${l.to}`;
  want(l, at, { type: oneOf(["many_to_one", "one_to_many", "one_to_one", "many_to_many"]), plain: isStr });
  for (const end of [l.from, l.to]) if (!entities.has(end)) err(`${at}: no entity "${end}"`);
}
for (const e of entities) if (!c.links.some((l) => l.from === e || l.to === e)) warn(`entity ${e} has no links`);
for (const m of c.measures) {
  want(m, `measure ${m.key}`, { key: isStr, label: isStr, plain: isStr, formula: isStr, entity: (v) => entities.has(v), goodDirection: oneOf(["up", "down", "none"]), campaignTypes: someOf(CAMPAIGNS), partnerSafe: isBool, availability: oneOf(AVAIL) });
}
for (const q of c.questions) { want(q, `question "${q.ask}"`, { ask: isStr }); if (!reports.has(q.report)) err(`question "${q.ask}": no report "${q.report}"`); }
for (const r of c.reports) {
  const at = `report ${r.key}`;
  want(r, at, { key: isStr, title: isStr, for: someOf(ROLES), when: oneOf(["daily", "end of cycle", "after"]), answers: isStr, decision: isStr, sections: (v) => Array.isArray(v) && v.length > 0, campaignTypes: someOf(CAMPAIGNS), origin: oneOf(["existing", "extended", "new"]), availability: oneOf(AVAIL) });
  if (!c.questions.some((q) => q.report === r.key)) warn(`${at}: no question leads to it`);
  for (const s of r.sections ?? []) {
    const where = `${at} / ${s.title}`;
    want(s, where, { campaignTypes: (v) => someOf(r.campaignTypes)(v), partnerSafe: isBool, title: isStr, show: oneOf(SHOW), query: (v) => v && typeof v === "object", availability: oneOf(AVAIL) });
    if (s.show !== "text" && s.availability === "now" && !KINDS.includes(s.query?.kind)) err(`${where}: marked now but has no query`);
    if (s.availability !== "now" && !/^(Not connected yet: |Can't be answered: )/.test(s.availabilityNote ?? "")) err(`${where}: not ready, but does not say why`);
  }
  // A replayed report must say, for every table, which days it covers.
  if (r.replayDefault && r.when === "daily") for (const s of r.sections) if (s.availability === "now" && s.query?.kind && !["day", "to date", "cycle"].includes(s.replay)) err(`${at} / ${s.title}: does not say which days it covers`);
  if (r.availability === "now" && r.sections.some((s) => s.availability !== "now")) err(`${at}: marked now but some sections are not`);
}
const ranks = c.reports.filter((r) => r.rank).map((r) => r.rank).sort((a, b) => a - b);
if (ranks.join() !== Array.from({ length: c.data === "hackathon" ? c.reports.length : 12 }, (_, i) => i + 1).join()) err(`ranks should be 1 to 12, got ${ranks}`);

// Everything marked "now", for real.
const pack = await getPack();
let ran = 0;
const jobs = [];
const check = (where, q, types, filter, o) => jobs.push(async () => {
  for (const k of [q.dimension, q.by, q.color, q.label, ...(q.columns ?? []), ...(q.filters ?? []).map((f) => f.dimension)].filter(Boolean)) if (!pack.dimensions.has(k)) err(`${where}: no dimension "${k}"`);
  for (const k of [q.measure, q.size, ...(q.measures ?? [])].filter(Boolean)) if (!pack.measures.has(k)) err(`${where}: no measure "${k}"`);
  if (filter && !pack.dimensions.has(filter)) return err(`${where}: no dimension "${filter}"`);
  const res = await runFor(q, types, filter, o); ran += filter ? types.length : 1;
  if (!res.ok) err(`${where}: ${res.error}`);
});
for (const e of c.entities) {
  if ((e.availability === "now") !== pack.entities.has(e.key)) err(`entity ${e.key}: marked ${e.availability}, but the live pack ${pack.entities.has(e.key) ? "has it" : "does not"}`);
  for (const f of e.fields) if (f.availability === "now" && !pack.dimensions.has(f.key)) err(`entity ${e.key}: field ${f.key} marked now but is not in the pack`);
}
for (const m of c.measures) if (m.availability === "now") check(`measure ${m.key}`, { kind: "value", measure: m.key }, m.campaignTypes, m.campaignFilter); else if (pack.measures.has(m.key)) warn(`measure ${m.key} is in the live pack now: run build.mjs`);
for (const r of c.reports) for (const s of r.sections) if (s.availability === "now" && s.query?.kind) check(`report ${r.key} / ${s.title}`, s.query, s.campaignTypes, s.campaignFilter, { ...s, days: r.replayDefault });
await pool(jobs, (job) => job());

// Two spellings of one place must not become two places. Compared inside the area above, because two areas can share a name.
const split = (s) => (s.match(/("([^"]|"")*"|[^,]*)(,|$)/g) ?? []).map((v) => v.replace(/,$/, "").replace(/^"|"$/g, "").replaceAll('""', '"'));
const placesIn = async (level, up, value) => {
  const at = `places, ${level}${value ? ` in ${value}` : ""}`;
  const r = await run({ kind: "breakdown", dimension: level, measure: "records", limit: 500, ...(up ? { filters: [{ dimension: up, op: "eq", value }] } : {}) }); ran++;
  if (!r.ok) { err(`${at}: ${r.error}`); return []; }
  if (r.rows >= 500) warn(`${at}: only the first 500 names were checked`);
  const names = r.lines.map((l) => split(l)[0]);
  for (const p of placeProblems(names)) err(`${at}: ${p}`);
  return names;
};
await placesIn("state");
for (const lga of await placesIn("lga")) for (const level of ["ward", "facility", "community"].filter((k) => pack.dimensions.has(k))) await placesIn(level, "lga", lga);
for (const k of pack.entities.keys()) if (!entities.has(k)) warn(`the live pack has entity ${k}, the catalogue does not`);
for (const k of pack.measures.keys()) if (!c.measures.some((m) => m.key === k)) warn(`the live pack has measure ${k}, the catalogue does not`);
const shown = new Set(c.entities.flatMap((e) => e.fields.map((f) => f.key)));
for (const k of pack.dimensions.keys()) if (!shown.has(k)) warn(`the live pack has dimension ${k}, the catalogue does not`);
// A partner report may keep internal sections: a UI leaves those out. It must still have something to show.
for (const r of c.reports) if (r.for.includes("partner") && !r.sections.some((s) => s.partnerSafe && s.show !== "text" && s.availability === "now")) err(`report ${r.key}: for partners, but nothing in it is partner-safe`);

const n = (a) => `${a.filter((x) => x.availability === "now").length} of ${a.length}`;
console.log(`${ran} queries run on ${base}`);
console.log(`now: ${n(c.entities)} entities, ${n(c.measures)} measures, ${n(c.reports)} reports, ${n(c.reports.flatMap((r) => r.sections))} report sections`);
for (const w of warnings) console.log(`warning: ${w}`);
for (const e of errors) console.log(`ERROR: ${e}`);
console.log(errors.length ? `FAILED with ${errors.length} errors` : "OK");
process.exit(errors.length ? 1 : 0);
