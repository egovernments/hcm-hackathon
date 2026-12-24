// Found on live on 24 December: a report about one day read like the whole campaign, and said that the data had changed because the message had named a state and the page a district.
import test from "node:test"; import assert from "node:assert/strict";
import { makeFacts } from "../src/read/facts.mjs";
const at = (path, target, treated) => ({ name: path.split("/").at(-1), level: ["state", "lga"][path.split("/").length - 1], path, parent: path.split("/").slice(0, -1).join("/"), target, treated, records: 90, outside: 0, unseen: 0, share: treated / target });
const places = [at("S", 200, 146), at("S/A", 100, 60), at("S/B", 100, 86), at("T", 100, 99), at("T/C", 100, 99)];
const facts = (days = {}) => makeFacts({ campaign: "X", type: "SMC", from: "2026-07-02", upTo: "2026-08-31", issues: [], places, total: { share: 245 / 300 }, ...days });
const some = (from, upTo) => facts({ scoped: true, from, upTo });
test("the headline names the day or the days", () => {
  const F = some("2026-07-05", "2026-07-05"); assert.equal(F.answer(F.get("")), "The campaign reached 81.7% of its target on 5 July 2026.");
  const G = some("2026-08-27", "2026-08-31"); assert.equal(G.answer(G.get("S")), "S reached 73.0% of its target from 27 to 31 August 2026.");
});
test("the whole campaign keeps its words", () => { const F = facts(); assert.equal(F.answer(F.get("")), "The campaign reached 81.7% of its target."); assert.equal(F.answer(F.get("S")), "S reached 73.0% of its target."); });
test("a state then and a district now is no change", () => { const F = some("2026-07-05", "2026-07-05"), p = F.get(""); assert.equal(F.look(p).top[0].place.path, "S/A"); assert.equal(F.otherFirst(p, "S"), ""); assert.equal(F.otherFirst(p, "S/A"), ""); assert.equal(F.otherFirst(p, undefined), ""); });
test("another place on the same level is a change", () => { const F = facts(); assert.equal(F.otherFirst(F.get(""), "S/B"), "B was first to look at then; now it is A."); });
