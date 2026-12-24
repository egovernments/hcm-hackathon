// The share of the target is the data service's own figure. This page never works it out where the service has one.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeFacts } from "../src/read/facts.mjs";
const place = (path, more) => ({ name: path.split("/").at(-1), level: ["state", "lga", "ward", "facility"][path.split("/").length - 1], path, parent: path.split("/").slice(0, -1).join("/"), target: 100, treated: 50, records: 60, outside: 0, unseen: 0, target_cycle_1: 40, treated_cycle_1: 20, ...more });
const facts = (places, more = {}, o) => makeFacts({ campaign: "X", type: "SMC", upTo: "2026-08-31", issues: [], places, ...more }, o);
test("the service's share is shown, for the whole and for a cycle", () => {
  const F = facts([place("S", { share: .61, share_cycle_1: .72 })], { total: { share: .63 } });
  assert.equal(F.counted(F.get("S")).share, .61); assert.equal(F.counted(F.get("S"), 1).share, .72); assert.equal(F.counted(F.get("")).share, .63);
});
test("a share held back stays empty: never 0, never worked out", () => {
  const F = facts([place("S", { share: null, share_cycle_1: null })], { total: { share: null } }, { partner: true });
  for (const p of ["", "S"]) assert.equal(F.counted(F.get(p)).share, null); assert.equal(F.counted(F.get("S"), 1).share, null);
});
test("a target without a single record is 0 of it, and no target is no share", () => {
  const F = facts([place("S", { share: null, treated: 0, records: 0 }), place("T", { share: null, target: 0 })]);
  assert.equal(F.counted(F.get("S")).share, 0); assert.equal(F.counted(F.get("T")).share, null);
});
test("a cycle in which a place sent nothing is 0 of its target, and the page says so; a count held back stays empty", () => {
  const cycles = (treated) => ({ share: .5, share_cycle_1: .9, share_cycle_2: .8, share_cycle_3: null, target_cycle_2: 40, treated_cycle_2: 32, target_cycle_3: 40, treated_cycle_3: treated });
  const F = facts([place("S", cycles(0))]), held = facts([place("S", cycles(null))], {}, { partner: true });
  assert.equal(F.counted(F.get("S"), 3).share, 0); assert.deepEqual(F.missing(F.get("S")), [3]); assert.match(F.trend(F.get("S")), /no (?:records|treatments recorded) in cycle 3/);
  assert.equal(held.counted(held.get("S"), 3).share, null); assert.deepEqual(held.missing(held.get("S")), []);
});
test("only without a figure from the service is it worked out here", () => { const F = facts([place("S")]); assert.equal(F.counted(F.get("S")).share, .5); });
test("the log's shares are read whole or with a decimal", () => {
  for (const x of ["39", "39.5"]) for (const [theme, finding, says] of [["Low coverage", `Reached ${x}% of target`, `Reached ${x}% of its target in cycle 3.`], ["Over 100% of target", `Reached 1${x}% of target`, `Reached 1${x}% of its target in cycle 3.`],
    ["Falling coverage", `From 6${x}% of target in cycle 1 to ${x}% in cycle 3`, `Fell from 6${x}% of its target in cycle 1 to ${x}% in cycle 3.`]]) {
    const F = facts([place("S"), place("S/A")], { issues: [{ state: "S", lga: "A", cycle: "Cycle 3", issue_theme: theme, issue_finding: finding, issue_place: "A" }] }); assert.equal(F.found(F.get("S/A"))[0].text, says); }
});
