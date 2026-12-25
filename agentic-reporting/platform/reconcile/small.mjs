// The part of the check that needs no service and no data: for GitHub, and before every commit. `reconcile --small` starts it.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { run, supersetFormulas } from "./lib/formulas.mjs";
import { readKnown, sift } from "./lib/known.mjs";
import { measures, reportMeasures } from "./lib/list.mjs";
import { catalogueNames, differ, supersetNames } from "./lib/names.mjs";
import { ROOT, partsOf, readPack } from "./lib/pack.mjs";
import { rangesDiffer } from "./ranges.mjs";

const bad = [], pack = readPack(), catalogue = JSON.parse(readFileSync(join(ROOT, "app/catalogue/catalogue.json"), "utf8"));
for (const k of reportMeasures(catalogue)) if (!pack.measure[k]) bad.push(`${k}: a report template uses it, the pack doesn't have it`);
for (const m of pack.measures) if (m.derived) for (const p of partsOf(m)) if (!pack.measure[p]) bad.push(`${m.key}: made of ${p}, which the pack doesn't have`);
const superset = supersetFormulas(); bad.push(...superset.bad);
if (existsSync(join(ROOT, "app/catalogue/definitions.mjs"))) { const failed = run("app/catalogue/definitions.mjs", ["--check"]); if (failed) bad.push(failed); }
let asked = 0; try { const r = rangesDiffer(); asked = r.asked; if (r.wrong.length) bad.push(`dates: pages and files choose other dates in ${r.wrong.length} of ${r.asked} cases, such as ${JSON.stringify(r.wrong[0])}`); } catch (e) { bad.push(`dates: could not be compared (${e.message.split("\n")[0]})`); }
const keys = new Set(measures(pack)), of = (m) => new Map([...m].filter(([k]) => keys.has(k)));
const names = sift(differ(catalogueNames(), [{ name: "Pack", names: of(new Map(pack.measures.map((m) => [m.key, m.label]))) }, { name: "Superset", names: of(await supersetNames()) }]), "name", readKnown());
for (const n of names.open) bad.push(`${n.measure}: ${n.place} says "${n.says}", the catalogue "${n.name}"`);
for (const b of bad) console.log(`  ${b}`);
if (superset.skipped) console.log(`  ${superset.skipped}`);
console.log(`${keys.size} measures checked against the pack and ${asked} choices of dates, without data: ${bad.length} differences, ${names.accepted.length} names known and accepted for now (known.json).`);
process.exit(bad.length ? 1 : 0);
