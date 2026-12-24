import test from "node:test";
import assert from "node:assert/strict";
import { lineOf, reportsOf } from "../public/js/calls.js";

const report = (id, data = {}) => ({ id, chain: id, type: "report.received", at: "2026-07-14T09:00:00Z", place: "Z/Belepim/Belozu", actor: { kind: "person", id: "caller-7" }, data: { channel: "call", kind: "shortage", confirmed: true, text: "My own words", ...data } });
test("a line names kind, place, time and what isn't confirmed, never the caller or their words", () => {
  const a = lineOf(report("a")), b = lineOf(report("b", { kind: "x", confirmed: false }));
  assert.equal(a.title, "Medicine running out, Belozu"); assert.doesNotMatch(a.meta, /confirmed/i);
  assert.equal(b.title, "Something else, Belozu"); assert.match(b.meta, /Not confirmed by the caller/);
  assert.doesNotMatch(JSON.stringify([a, b]), /caller-7|My own words/);
});
test("every collected report stands in the list in its order; one that doesn't load is counted, never dropped", async () => {
  const asked = [], ids = Array.from({ length: 20 }, (_, i) => `r${i}`);
  const load = async (path) => { const id = path.split("/").at(-1); asked.push(id); if (id === "r5") throw new Error("404"); return { events: [report(id), { id: "later", chain: id }] }; };
  const all = await reportsOf(ids, () => [report("r0")], load);
  assert.deepEqual(all.map((e) => e?.id ?? null), ids.map((id) => (id === "r5" ? null : id))); assert.ok(!asked.includes("r0")); assert.equal(asked.length, 19);
});
test("the kind the agents understood counts, the last one, and only for its own report", async () => {
  const sorted = (id, kind) => ({ id: `s-${id}-${kind}`, chain: id, type: "call.sorted", data: { report: id, kind, before: "other" } });
  const load = async () => ({ events: [report("b", { kind: "other" }), sorted("b", "shortage"), sorted("b", "health")] });
  const all = await reportsOf(["a", "b"], () => [report("a", { kind: "other" }), sorted("b", "refusal")], load);
  assert.deepEqual(all.map((e) => lineOf(e).title), ["Something else, Belozu", "Side effect or illness, Belozu"]);
});
