// The page and the file service (services/export/exporter/sentences.py) say these sentences each in their own language until the page takes them
// from the file service. Both read one list of cases, so a change on one side alone turns red here or in tests/test_sentences.py there.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { STATES } from "../../../app/catalogue/place-state.mjs";
import { makeFacts } from "../src/read/facts.mjs";
import { whereStarted } from "../src/read/started.mjs";

const all = JSON.parse(readFileSync(new URL("../../../services/export/tests/sentences.json", import.meta.url), "utf8")), here = (k) => all[k].filter((x) => x.only !== "service");
const row = (level, path, cycles) => ({ level, path, name: path.split("/").at(-1), parent: path.split("/").slice(0, -1).join("/"), target: 0, treated: 0, records: 0, ...Object.fromEntries(cycles.flatMap(([d, t], i) => [[`treated_cycle_${i + 1}`, d], [`target_cycle_${i + 1}`, t]])), ...["treated", "target", "records"].reduce((o, k, i) => ({ ...o, [k]: cycles.reduce((a, c) => a + c[i], 0) }), {}) });
/** A state with one district, one ward, the clinics that fell silent, and one clinic for everything else. */
const campaign = (cycles, clinics = []) => {
  const quiet = clinics.map(([name, target, before]) => [name, cycles.map((_, i) => i === cycles.length - 1 ? [0, target, 0] : [before, target, before])]), rest = cycles.map((c, i) => c.map((v, k) => v - quiet.reduce((a, [, q]) => a + q[i][k], 0))), clinic = [["Everything else", rest], ...quiet];
  const issues = clinic.flatMap(([name, c]) => c.flatMap(([, , records], i) => records ? [] : [{ state: "S", lga: "D", ward: "W", facility: name, cycle: `Cycle ${i + 1}`, issue_theme: "Not reported", issue_place: name, issue_finding: "" }]));
  return makeFacts({ campaign: "c", type: "SMC", upTo: "2026-08-31", issues, places: [row("state", "S", cycles), row("lga", "S/D", cycles), row("ward", "S/D/W", cycles), ...clinic.map(([name, c]) => row("facility", `S/D/W/${name}`, c))] });
};
for (const x of here("trend")) test(`trend: ${x.case}`, () => { const F = campaign(x.cycles, x.clinics); assert.equal(F.trend(F.root) || null, x.says); });
for (const x of here("reached")) test(`result: ${x.case}`, () => { const F = campaign([[x.done, x.target, x.done]]), p = x.place ? { ...F.root, level: "lga", name: x.place } : F.root; assert.equal(F.answer(p), x.says); });
for (const x of here("started")) test(`where it has started: ${x.case}`, () => {
  const key = Object.fromEntries(Object.entries(STATES).map(([k, v]) => [v, k])), left = Object.fromEntries(Object.entries(x.left).map(([k, v]) => { assert.ok(key[k], k); return [key[k], v]; }));
  const got = whereStarted({ whole: { overall: x.overall, started: x.there }, last: { overall: x.last, started: x.last }, left, cycle: "Cycle 3" });
  assert.deepEqual([got?.email || null, got?.sms || null], [x.text, x.short]);
});
