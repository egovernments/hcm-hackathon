// Adds or refreshes the range fields in a catalogue that is already built: node add-ranges.mjs [catalogue.json]
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { base, getPack, NOW } from "./lib.mjs";
import { addRanges, readPeriods } from "./ranges.mjs";
const file = new URL(process.argv[2] ?? "catalogue.json", import.meta.url).pathname, cat = JSON.parse(readFileSync(file, "utf8"));
// Some sections carry their own rule in "over". A catalogue built before it was kept there would lose those rules: do a full build instead.
if (cat.data !== "hackathon" && !cat.reports.some((r) => r.sections.some((s) => s.over))) { console.error("This catalogue does not keep each section's own date rule. Run build.mjs, then validate.mjs."); process.exit(1); }
addRanges(cat, await getPack(), await readPeriods(base, NOW));
writeFileSync(`${file}.tmp`, JSON.stringify(cat, null, 1) + "\n"); renameSync(`${file}.tmp`, file);
for (const p of cat.periods) console.log(p.campaign, p.cycle, p.from, p.to, "main", p.main.from, p.main.to, p.mopUp ? `mop-up ${p.mopUp.from} ${p.mopUp.to}` : "no mop-up days");
