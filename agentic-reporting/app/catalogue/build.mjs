// Builds catalogue.json from source/*.mjs. Availability is never typed by hand: it is worked out from the live pack.
//   node build.mjs            write catalogue.json (temp file, then rename)
//   node build.mjs --dry      report only
// "now" = the key is in the live pack, and the query returned data from the API a moment ago for every campaign type it claims.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { asText, base, campaignFilterOf, explain, getPack, NOW, pool, runFor } from "./lib.mjs";
import { addRanges, readPeriods } from "./ranges.mjs";
import callsReport from "./source/calls-report.mjs";

const here = new URL(".", import.meta.url).pathname;
const load = async (f) => (await import(`./source/${f}.mjs`)).default;
const [entitiesBase, dimensionsBase, linksBase, measuresBase, questionsBase, reportsBase, hidden, daily, checks, anomalies, past, calls] = await Promise.all(
  ["entities", "dimensions", "links", "measures", "questions", "reports", "not-for-partners", "daily-report", "procedure-checks", "anomalies", "starts-and-past", "calls"].map(load));
const pack = await getPack();
const more = Object.fromEntries(["entities", "measures", "dimensions"].map((k) => [k, [...past[k], ...calls[k]]])); // both are shown once the pack has their keys
const LATER = "needs-hackathon-data";
const calledIn = callsReport(pack); if (calledIn.missing.length) console.log(`"What people called in" waits for: ${calledIn.missing.join(", ")}`);
const entitiesSrc = [...entitiesBase, ...checks.entities, ...more.entities.filter((e) => pack.entities.has(e.key))], links = [...linksBase, ...checks.links];
const measuresSrc = [...measuresBase.map((m) => (daily.measureNotes[m.key] ? { ...m, note: [m.note, daily.measureNotes[m.key]].filter(Boolean).join(" ") } : m)), ...daily.measures, ...checks.measures, ...[...anomalies.measures, ...more.measures].filter((m) => pack.measures.has(m.key)).map(({ internal, ...m }) => m)];
const dimensionsSrc = [...dimensionsBase, ...daily.dimensions, ...checks.dimensions, ...anomalies.dimensions, ...more.dimensions];
const questions = [...questionsBase, ...daily.questions, ...checks.questions, ...anomalies.questions, ...calledIn.questions];
const reportsSrc = [...reportsBase.map((r) => daily.reports.find((d) => d.key === r.key) ?? r), ...daily.reports.filter((d) => !reportsBase.some((r) => r.key === d.key)), ...checks.reports, ...calledIn.reports];
// The Anomalies part goes before the closing words of the two progress reports. Some sections wait for keys the pack may not have yet.
const inPack = (k) => pack.measures.has(k) || pack.dimensions.has(k);
for (const r of reportsSrc) {
  const extra = (anomalies[r.key] ?? []).filter((s) => (s.requires ?? []).every(inPack) && !s.until?.every(inPack)).map(({ requires, until, ...s }) => s), end = r.sections.findLastIndex((s) => s.show !== "text") + 1;
  if (extra.length) r.sections = [...r.sections.slice(0, end), ...extra, ...r.sections.slice(end)];
}
// A percentage of a target never stands alone: beside it go what was treated where there is no target (left out of the percentage) and the
// target of places with no records (kept in it). Added here so that no report can forget them.
const BESIDE = { target_achievement: ["treated_without_target", "target_without_records"], net_coverage: ["nets_without_target", "target_nets_without_records"] };
BESIDE.household_coverage = BESIDE.target_achievement;
for (const r of reportsSrc) {
  const seen = new Set(), late = new Map();
  // "Treated" on its own counts everyone, so beside a percentage it says so, and the left-out figure stands right after it.
  const share = r.sections.some((s) => s.query?.kind === "value" && s.query.measure === "target_achievement"), all = share ? r.sections.find((s) => s.query?.kind === "value" && s.query.measure === "treated" && s.show === "kpi") : undefined;
  r.sections = r.sections.flatMap((s) => {
    if (s === all) return [{ ...s, note: [s.note, "Everyone treated, also where there is no target. The percentage leaves those places out."].filter(Boolean).join(" ") }, ...(late.get("treated_without_target") ?? [])];
    const extra = BESIDE[s.query?.measure];
    if (!extra) return [s];
    if (s.query.kind === "breakdown" && s.show === "table") {
      const has = s.query.measures ?? [], add = extra.filter((k) => !has.includes(k));
      return [{ ...s, query: { ...s.query, measures: [...has, ...add].slice(0, 11) } }];
    }
    if (s.query.kind !== "value" || seen.has(extra[0])) return [s];
    seen.add(extra[0]);
    const more = extra.map((k) => ({ ...s, title: measuresSrc.find((m) => m.key === k).label, query: { ...s.query, measure: k }, note: k.includes("without_target") ? "Not in the percentage." : "Counted in the percentage, as not reached." }));
    if (all && extra[0] === "treated_without_target" && r.sections.indexOf(all) > r.sections.indexOf(s)) { late.set(extra[0], more); return [s]; }
    return [s, ...more];
  });
}
// The High line belongs to the pack: quote the number it uses.
const highLine = /High (\d+)%/.exec(pack.dimensions.get("performance_status")?.hint ?? "")?.[1];
const failures = [];

// Partner-safe: only what the access policy opens, read from the pack's visibility.json. Without a decision a key stays closed, and without the file
// nothing is built. Our own list opens nothing: it only says where it differs.
const visFile = `${here}../packs/campaign/visibility.json`;
const vis = existsSync(visFile) ? JSON.parse(readFileSync(visFile, "utf8")) : null;
for (const kind of ["measures", "dimensions"]) if (!Object.values(vis?.[kind] ?? {}).some((x) => typeof x === "boolean")) {
  console.error(`packs/campaign/visibility.json is missing or decides no ${kind}, so nothing is built. Run: node scripts/make-visibility.mjs packs/campaign`); process.exit(1);
}
const hiddenSet = new Set([...hidden.flat(), ...more.measures.map((m) => m.key), ...[...checks.measures, ...anomalies.measures].filter((m) => /never proof/.test(m.note ?? "")).map((m) => m.key)]);
const disagree = [], undecided = [];
const partnerSafe = (kind, key, ours) => {
  const theirs = Object.hasOwn(vis[kind], key) ? vis[kind][key] : undefined;
  if (typeof theirs !== "boolean") { undecided.push(key); return false; }
  if (theirs !== ours) disagree.push(`${key}: pack ${theirs}, ours ${ours}`);
  return theirs;
};

// Which dimensions can be shown as columns of each thing, asked of the API.
const dims = new Map(dimensionsSrc.map(([key, label, plain, o = {}]) => {
  const type = o.type ?? { number: "number", time: "time" }[pack.dimensions.get(key)?.type] ?? "text";
  return [key, { key, label, plain: highLine ? plain.replace(/Moderate 70 to \d+%, High \d+%/, `Moderate 70 to ${highLine - 1}%, High ${highLine}%`) : plain, type, sensitive: !!o.sensitive, partnerSafe: partnerSafe("dimensions", key, !o.sensitive && !o.internal), availability: "now" }];
}));
const liveDims = [...pack.dimensions.keys()].filter((k) => dims.has(k));
const entities = await pool(entitiesSrc, async (e) => {
  const live = pack.entities.has(e.key);
  const ok = live ? await pool(liveDims, async (k) => (await explain({ kind: "rows", entity: e.key, columns: [k] })).ok) : [];
  const own = liveDims.filter((_, i) => ok[i]);
  const extra = e.fields.filter((f) => !own.includes(f.key)).map((f) => ({ ...f, partnerSafe: Object.hasOwn(vis.dimensions, f.key) && vis.dimensions[f.key] === true && !f.sensitive && !hiddenSet.has(e.key), availability: LATER }));
  return { ...e, fields: [...own.map((k) => dims.get(k)), ...extra], availability: live ? "now" : (e.availability ?? LATER), ...(live ? {} : { availabilityNote: "Not connected yet." }) };
});

// notConnected: refused today, though the links lead there in "many to one" steps. Anything in neither list can't be answered.
const reach = (from) => {
  const seen = new Set([from]), todo = [from];
  while (todo.length) { const at = todo.pop(); for (const l of links) if (l.from === at && l.type.endsWith("_to_one") && !seen.has(l.to)) { seen.add(l.to); todo.push(l.to); } }
  return seen;
};
const fieldsOf = new Map(entities.map((e) => [e.key, new Set(e.fields.filter((f) => f.availability === "now").map((f) => f.key))]));
const plainDims = liveDims.filter((k) => pack.dimensions.get(k).type !== "time");
// Whether a measure can be split by a dimension depends only on the two things they belong to, so ask once per pair.
const asked = new Map();
const canSplit = (m, dimension) => {
  const k = `${pack.measures.get(m.key).entity}/${dimension}`;
  if (!asked.has(k)) asked.set(k, explain({ kind: "breakdown", dimension, measure: m.key }).then((r) => r.ok));
  return asked.get(k);
};
const measures = await pool(measuresSrc, async (m) => {
  const safe = partnerSafe("measures", m.key, !hiddenSet.has(m.key) && !hiddenSet.has(m.entity));
  const { needs, ...rest } = m;
  const later = { ...rest, partnerSafe: safe, groupBy: [], notConnected: [], overTime: false, campaignFilter: null, availability: m.availability ?? LATER, availabilityNote: needs ? `Not connected yet: ${needs}.` : "Not connected yet." };
  if (!pack.measures.has(m.key)) return later;
  const query = { kind: "value", measure: m.key }, campaignFilter = await campaignFilterOf(query);
  const res = await runFor(query, m.campaignTypes, campaignFilter);
  if (!res.ok) { failures.push(`measure ${m.key}: ${res.error}`); return later; }
  const ok = await pool(plainDims, (dimension) => canSplit(m, dimension));
  const near = reach(m.entity);
  return { ...rest, partnerSafe: safe, groupBy: plainDims.filter((_, i) => ok[i]), notConnected: plainDims.filter((d, i) => !ok[i] && [...near].some((e) => fieldsOf.get(e)?.has(d))),
    overTime: (await explain({ kind: "series", measure: m.key, grain: "day" })).ok, campaignFilter, availability: "now" };
}, 2);

const safeKey = new Map([...measures.map((m) => [m.key, m.partnerSafe]), ...[...dims.values()].map((d) => [d.key, d.partnerSafe])]);
const keysOf = (q) => [q.measure, ...(q.measures ?? []), q.dimension, q.by, q.color, q.size, q.label, ...(q.columns ?? []), ...(q.filters ?? []).map((f) => f.dimension)].filter(Boolean);
const reports = await pool(reportsSrc, async (r) => {
  const sections = [];
  for (const { never, needs, ...s } of r.sections) {
    const campaignTypes = s.campaignTypes ?? r.campaignTypes;
    const out = { ...s, campaignTypes, query: s.query ?? {}, partnerSafe: true };
    if (never) { sections.push({ ...out, availability: "idea", availabilityNote: `Can't be answered: ${never}` }); continue; }
    if (s.show === "text" && !s.query) { sections.push({ ...out, availability: "now" }); continue; }
    let note = needs && `${needs[0].toLowerCase()}${needs.slice(1)}`;
    if (s.query) {
      const campaignFilter = await campaignFilterOf(s.query);
      const res = await runFor(s.query, campaignTypes, campaignFilter, { ...s, days: r.replayDefault });
      if (res.ok) { sections.push({ ...out, partnerSafe: keysOf(s.query).every((k) => safeKey.get(k) ?? false), campaignFilter, availability: "now" }); continue; }
      failures.push(`${r.key} / ${s.title}: ${res.error}`);
      note ??= "this section does not run on the current data";
    }
    sections.push({ ...out, query: {}, partnerSafe: false, needs, availability: LATER, availabilityNote: `Not connected yet: ${note}.` });
  }
  const data = sections.filter((s) => s.show !== "text");
  return { ...r, sections, availability: sections.every((s) => s.availability === "now") ? "now" : LATER, sectionsNow: data.filter((s) => s.availability === "now").length, sectionsTotal: data.length };
}, 3);

const n = (a) => `${a.filter((x) => x.availability === "now").length}/${a.length}`;
console.log(`pack at ${base}: ${pack.entities.size} entities, ${pack.dimensions.size} dimensions, ${pack.measures.size} measures`);
console.log(`now: entities ${n(entities)}, measures ${n(measures)}, reports ${n(reports)}, sections ${n(reports.flatMap((r) => r.sections))}`);
if (failures.length) console.log(`written but not running, so not marked now:\n  ${failures.join("\n  ")}`);
console.log(`partner-safe: ${disagree.length} differences from the pack's visibility.json, theirs used${disagree.map((d) => `\n  ${d}`).join("")}`);
if (undecided.length) console.log(`no decision in visibility.json, so closed for partners: ${undecided.join(", ")}`);
const gap = (what, live, ours) => { const g = [...live].filter((k) => !ours.has(k)); if (g.length) console.log(`in the pack, not in the catalogue: ${what} ${g.join(", ")}`); };
gap("entities", pack.entities.keys(), new Set(entitiesSrc.map((e) => e.key)));
gap("dimensions", pack.dimensions.keys(), dims);
gap("measures", pack.measures.keys(), new Set(measuresSrc.map((m) => m.key)));
if (!process.argv.includes("--dry")) {
  const tmp = `${here}.catalogue.${process.pid}.tmp`;
  writeFileSync(tmp, asText(addRanges({ entities, links, measures, questions, reports, terms: daily.terms }, pack, await readPeriods(base, NOW))));
  renameSync(tmp, `${here}catalogue.json`);
  console.log("wrote catalogue.json");
}
