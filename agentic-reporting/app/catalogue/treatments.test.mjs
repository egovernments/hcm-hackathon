// Treatments and children are two counts: a second record of the same child in a cycle is one more treatment, but not one more child.
// Belepim, cycle 3: 4,842 treatments and 4,828 children. Whoever reads a name has to see which of the two it is.
//   node --test app/catalogue/treatments.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import measures from "./source/measures.mjs";
import more from "./source/starts-and-past.mjs";

const read = (f) => readFileSync(new URL(f, import.meta.url), "utf8"), built = new Map(JSON.parse(read("catalogue.json")).measures.map((m) => [m.key, m])), names = JSON.parse(read("definitions.json")), pack = read("../packs/campaign/pack.yaml");
const nameOf = (key, o = names) => { if (!o || typeof o !== "object") return undefined; if (o[key]?.name) return o[key].name; for (const x of Object.values(o)) { const n = nameOf(key, x); if (n) return n; } };
const CYCLES = [1, 2, 3];

test("a count of treatments never calls itself children", () => {
  for (const key of ["treated", "treated_once", ...CYCLES.map((n) => `treated_cycle_${n}`), ...CYCLES.map((n) => `treated_in_coverage_cycle_${n}`)]) assert.doesNotMatch(built.get(key).label, /child/i, key);
});
test("the two counts of a cycle say what they are, and each points at the difference", () => {
  for (const n of CYCLES) {
    const t = built.get(`treated_cycle_${n}`), c = built.get(`children_cycle_${n}`);
    assert.equal(t.label, `Treatments in cycle ${n}`); assert.match(t.plain, /not children.*second record/);
    assert.equal(c.label, `Children treated in cycle ${n}, each counted once`); assert.match(c.plain, /lower than the treatments.*second records/);
  }
});
test("source, built catalogue, definitions and pack carry one name", () => {
  const source = new Map([...measures, ...(more.measures ?? [])].map((m) => Array.isArray(m) ? [m[0], m[1]] : [m.key, m.label]));
  for (const key of CYCLES.flatMap((n) => [`treated_cycle_${n}`, `children_cycle_${n}`])) {
    const label = built.get(key).label, line = pack.split("\n").find((l) => l.includes(`- { key: ${key},`));
    assert.equal(source.get(key), label, `${key} in source/measures.mjs`); assert.equal(nameOf(key), label, `${key} in definitions.json`); assert.ok(line.includes(`label: "${label}"`), `${key} in pack.yaml`);
  }
});
