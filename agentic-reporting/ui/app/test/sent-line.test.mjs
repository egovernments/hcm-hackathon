// "The figures from then were not kept" is a detail, not the first thing the person who gets a report reads. A real change stays at the top.
import test from "node:test"; import assert from "node:assert/strict";
import { makeFacts } from "../src/read/facts.mjs"; import { reportPage } from "../src/read/html.mjs";
const place = { name: "S", level: "state", path: "S", parent: "", target: 100, treated: 80, records: 90, outside: 0, unseen: 0, share: .8 };
const F = makeFacts({ campaign: "X", type: "SMC", from: "2026-07-02", upTo: "2026-08-31", issues: [], places: [place] });
const page = (sent) => { const h = reportPage({ F, p: F.get("S"), base: "/r/x", here: "/r/x", report: { title: "T", campaign: { name: "X" }, edit: "/", at: [] }, parts: [], notes: [], source: { at: "2026-12-24T03:00:00Z" }, sent }), i = h.indexOf("How is this counted?"); assert.ok(i > 0); return [h.slice(0, i), h.slice(i)]; };
const at = "2026-12-23T18:00:00Z";
test("not kept: said once, under How is this counted?", () => {
  for (const [word, says] of [["sent", "Sent on"], ["shared", "Shared on"]]) { const [top, detail] = page({ at, word, kind: "unknown" }); assert.doesNotMatch(top, /not kept|rd-sent/); assert.equal(detail.split("were not kept").length, 2); assert.ok(detail.includes(says)); }
});
test("changed, or still the same: at the top as before", () => {
  const [top, detail] = page({ at, word: "sent", kind: "changed", now: "80.0%", then: "75.0%", first: "" }); assert.match(top, /80\.0% now, 75\.0% when sent/); assert.doesNotMatch(detail, /when sent|not kept/);
  assert.match(page({ at, word: "sent", kind: "same" })[0], /The figure is still the same/);
});
test("never sent: nothing about it", () => assert.doesNotMatch(page(null).join(""), /not kept|rd-sent/));
