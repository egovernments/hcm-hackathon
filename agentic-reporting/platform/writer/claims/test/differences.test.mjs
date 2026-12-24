// There are two copies of the sentence checker: the app's (ui/app/src/claims/claims.ts) and the writer's (../src/claims/claims.ts),
// which is newer. This keeps every sentence of our lists that they judge differently, as [the app's, the writer's], so neither drifts
// unseen. If a copy was improved on purpose, change the list. The app's copy has to catch up on these.   node --test test/differences.test.mjs
import { test } from "node:test"; import assert from "node:assert/strict";
import { check as app } from "../../../../ui/app/src/claims/claims.ts"; import { check as writer } from "../src/claims/claims.ts";
import { CHAT, COUNT, DAYS, daysFacts, NETS, netFacts, placeFacts, LATER, OWN, chatFacts, made, ownFacts } from "./claims.swaps.mjs";
const verdict = (check, t, facts) => { const all = check(t, facts).sentences.map((v) => v.result); return all.includes("contradicts") ? "wrong" : all.every((r) => r === "agrees" || r === "plain") ? "passes" : "unchecked"; };
const differences = (list, facts) => Object.fromEntries(list.map((t) => [t, [verdict(app, t, facts), verdict(writer, t, facts)]]).filter(([, [a, w]]) => a !== w));
const both = (x) => [...x.bad, ...x.good];
test("one figure per place, cycle and measure: no difference", () => {
  assert.deepEqual(differences(both(CHAT), chatFacts), {}); assert.deepEqual(differences([...both(OWN), ...both(LATER), ...[...made(ownFacts)].map(([t]) => t)], ownFacts), {});
});
test("counts of places, and wards inside their district", () => assert.deepEqual(differences(both(COUNT), placeFacts), {
  "Dova is the lowest of 3 districts, at 51.2% of its target.": ["unchecked", "passes"], // true, but the app's copy can't count places
  "1 of 3 districts reached 95% of its target or more.": ["wrong", "passes"], "2 of 3 districts reached 80% of their target or more.": ["unchecked", "passes"],
  "2 of 4 wards ended under 70% of their target.": ["unchecked", "passes"], "None of the 4 wards ended under 40% of their target.": ["unchecked", "passes"],
  "Limo in Dova reached 65.5% of its target.": ["unchecked", "passes"], "In Dova, the ward of Sarn reached 40.2% of its target.": ["unchecked", "passes"],
}));
test("a report about a few days", () => assert.deepEqual(differences(both(DAYS), daysFacts), {
  "After Kelo, the next lowest is Bruen, with 77.0% of the target for these days.": ["unchecked", "passes"], "1 of 3 districts reached 95% of target or more.": ["wrong", "passes"],
  "2 of the 3 health facilities with a target and records ended under 70% of the target for these days.": ["unchecked", "passes"], "Zemebodor reached 78.9% of the target for these days. That is a gap of 21.1 points.": ["unchecked", "passes"],
}));
test("bed nets, with three shares of a target", () => assert.deepEqual(differences(both(NETS), netFacts), { "1 of 3 districts reached 95% of target or more.": ["wrong", "passes"] }));
