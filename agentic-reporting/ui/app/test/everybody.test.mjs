// Refused, not treated and every reason count everybody, also at places with no target, as the data service, Home and the files do. Only the share leaves those places out.
import test from "node:test"; import assert from "node:assert/strict";
import { makeFacts } from "../src/read/facts.mjs"; import { reportPage } from "../src/read/html.mjs"; import { mayBeWhy } from "../server/drill.mjs";
// The counts of 24 December: the whole campaign, Tovunambo, and Kraitte with Triumbo Health Post, which has no target.
const at = (path, target, refused, absent) => ({ name: path.split("/").at(-1), level: ["state", "lga", "ward", "facility"][path.split("/").length - 1], path, parent: path.split("/").slice(0, -1).join("/"), target, treated: target ? 90 : 12, records: 300, outside: target ? 0 : 12, unseen: 0, refused, absent });
const places = [at("Tovunambo", 100, 130, 270), at("Tovunambo/Kraitte", 100, 130, 270), at("Tovunambo/Kraitte/W", 100, 130, 270), at("Tovunambo/Kraitte/W/Triumbo Health Post", 0, 28, 43), at("Tovunambo/Kraitte/W/Other", 100, 102, 227)];
const F = (o) => makeFacts({ campaign: "X", type: "SMC", from: "2026-07-02", upTo: "2026-08-31", issues: [], places, total: { refused: 130, absent: 270 } }, o);
test("the reasons and their total are the service's own", () => { for (const p of ["Tovunambo", "Tovunambo/Kraitte"]) { const r = F().reasons(F().get(p)); assert.equal(r.total, 400); assert.equal(r.list.find((x) => x.key === "refused").count, 130); } });
test("the page says that total, and the panel the same count", () => {
  const f = F(), p = f.get("Tovunambo"), h = reportPage({ F: f, p, base: "/r/x", here: "/r/x", report: { title: "T", campaign: { name: "X" }, edit: "/", at: [] }, parts: [], notes: [], source: { at: "2026-12-24T03:00:00Z" }, sent: null });
  assert.match(h, /Of 400 visits that ended with no treatment</); assert.match(h, /<b class="num">130/); assert.doesNotMatch(h, /more at a health facility|out of the reasons/); assert.match(h, /left out of the share\./);
  assert.equal(mayBeWhy(f, p).said.find((x) => x.label === "Refused").count, 130);
});
