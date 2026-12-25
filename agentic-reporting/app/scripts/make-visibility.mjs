// Writes visibility.json for a pack folder from the access policy, which decides (platform/access/policy.yaml). Nothing is kept by hand.
// true: a partner may see it. A key the policy doesn't know is false, and is listed so that the access owner can add it.
// The catalogue reads this file, and the access policy reads its list of keys.
//   node scripts/make-visibility.mjs packs/campaign [--check] [--strict]
//   --check writes nothing and fails if the file is out of date. --strict fails if the policy doesn't know a key.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
const lib = new URL("../../platform/access/lib/policy.mjs", import.meta.url).pathname;
const { loadPolicy, roleRules } = await import(process.env.ACCESS_LIB ?? lib);
const { parse } = createRequire(process.env.ACCESS_LIB ?? lib)("yaml");
const dir = process.argv[2] ?? "packs/campaign", file = join(dir, "visibility.json"), P = loadPolicy(), tenant = P.data.shared_rules_kept_by, partner = roleRules(P, tenant, "partner");
const pack = parse(readFileSync(join(dir, "pack.yaml"), "utf8")), unknown = [];
const part = (list, rules, kind) => Object.fromEntries(list.map(({ key }) => { if (!rules[key]) unknown.push(`${kind} ${key}`); return [key, rules[key] ? rules[key].how !== "never" : false]; }));
const out = { $note: `Generated from platform/access/policy.yaml (${tenant}, role partner) by app/scripts/make-visibility.mjs. Don't edit. true: a partner may see it.`,
  measures: part(pack.measures, partner.measures, "measure"), dimensions: part(pack.dimensions, partner.splits, "dimension") };
const text = JSON.stringify(out, null, 1) + "\n", yes = (o) => Object.values(o).filter(Boolean).length;
console.log(`partners see ${yes(out.measures)} of ${pack.measures.length} measures and ${yes(out.dimensions)} of ${pack.dimensions.length} dimensions`);
if (unknown.length) console.log(`hidden because the policy doesn't know them: ${unknown.join(", ")}`);
if (unknown.length && process.argv.includes("--strict")) { console.error("The access owner must add these keys to a group in platform/access/policy.yaml first. Until then everyone the policy limits loses them, and every coverage percentage built on them."); process.exit(1); }
if (process.argv.includes("--check")) { if (!existsSync(file) || readFileSync(file, "utf8") !== text) { console.error(`${file} is out of date`); process.exit(1); } }
else writeFileSync(file, text);
