// The unfinished reports as the page keeps them, against the server's own rules (server/drafts.mjs): two tabs, a slow line, an undo. No browser and no service.
import assert from "node:assert/strict"; import test from "node:test";
import { shelf } from "../src/report/shelf.ts";
import { changed } from "../server/drafts.mjs";
const spec = (title, n) => ({ title, sections: Array.from({ length: n }, (_, i) => ({ id: title + i })) });
let clock = 0; const now = () => new Date(Date.UTC(2026, 11, 24) + ++clock * 1000).toISOString();
/** One account and as many tabs as asked for. A tab's writes go out with send(), as after its half second. */
function account(all = {}) {
  const kept = () => Object.values(all.drafts ?? {}).map((d) => `${d.spec.title} ${d.spec.sections.length}`).sort();
  const tab = () => {
    const due = new Set(), s = shelf((id) => due.add(id), now), met = []; s.fill(structuredClone(all.drafts));
    const send = () => { while (due.size) { const [id] = due; due.delete(id); try { all = changed(all, id, structuredClone(s.body(id)), now()); s.kept(id, all.drafts[id]?.rev ?? 0); } catch (e) { assert.equal(e.status, 409); met.push([id, s.beside(id)]); s.fill(structuredClone(all.drafts), (x) => due.has(x)); } } };
    return { s, send, met, due };
  };
  return { tab, kept };
}
const titles = (t) => t.s.list().map((d) => `${d.spec.title} ${d.spec.sections.length}`).sort();
test("a new report beside an unfinished one: both are there, here and after a reload", () => {
  const a = account(), t = a.tab(); t.s.write("draft-a", spec("A", 6), null); t.send(); t.s.write("draft-b", spec("Ranking", 1), null); t.send();
  assert.deepEqual(a.kept(), ["A 6", "Ranking 1"]); assert.deepEqual(titles(a.tab()), ["A 6", "Ranking 1"]); assert.equal(t.s.list()[0].id, "draft-b", "the newest first");
});
test("throwing one away leaves the other, and Undo brings it back, before and after it was written", () => {
  const a = account(), t = a.tab(); for (const x of ["a", "b"]) t.s.write(`draft-${x}`, spec(x, 2), null); t.send();
  let undo = t.s.drop("draft-a"); undo(); t.send(); assert.deepEqual(a.kept(), ["a 2", "b 2"]); undo = t.s.drop("draft-a"); t.send(); assert.deepEqual(a.kept(), ["b 2"]); undo(); t.send(); assert.deepEqual(a.kept(), ["a 2", "b 2"]); assert.deepEqual(t.met, []);
});
test("the same report in two tabs: both versions are kept, and the later tab goes on with its own", () => {
  const a = account(), one = a.tab(), of = { id: "r_1", version: 3 }; one.s.write("draft-a", spec("A", 2), of); one.send(); const two = a.tab();
  one.s.write("draft-a", spec("A", 3), of); one.send(); two.s.write("draft-a", spec("A", 5), of); two.send(); assert.deepEqual(a.kept(), ["A 3", "A 5"]); assert.equal(two.met.length, 1);
  two.s.write("draft-a", spec("A", 6), of); two.send(); assert.deepEqual(a.kept(), ["A 3", "A 6"], "the open page still says the old id"); assert.equal(two.met.length, 1); assert.equal(two.s.ofSaved("r_1").spec.sections.length, 6); assert.equal(two.s.get("draft-a").saved.version, 3);
});
test("thrown away here, changed there: it stays", () => {
  const a = account(), one = a.tab(); one.s.write("draft-a", spec("A", 2), null); one.send(); const two = a.tab(); one.s.write("draft-a", spec("A", 3), null); one.send(); two.s.drop("draft-a"); two.send(); assert.deepEqual(a.kept(), ["A 3"]); assert.deepEqual(two.met, [["draft-a", null]]); assert.deepEqual(titles(two), ["A 3"]);
});
test("thrown away there, still being written here: it stays", () => { const a = account(), one = a.tab(); one.s.write("draft-a", spec("A", 2), null); one.send(); const two = a.tab(); one.s.drop("draft-a"); one.send(); two.s.write("draft-a", spec("A", 4), null); two.send(); assert.deepEqual(a.kept(), ["A 4"]); });
test("opening a report writes nothing; reading again doesn't touch what still has to go out", () => {
  const a = account(), t = a.tab(); t.s.write("draft-a", spec("A", 2), null); t.send(); assert.equal(t.s.write("draft-a", spec("A", 2), null), false); assert.equal(t.due.size, 0);
  // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- fill() is the shelf's own, not an array's
  t.s.write("draft-a", spec("A", 3), null); t.s.fill({}, (id) => t.due.has(id)); assert.deepEqual(titles(t), ["A 3"]);
});
test("an answer goes into the report last worked on; after saving or throwing it away into none", () => { const t = account().tab(); t.s.write("draft-a", spec("A", 1), null); t.s.write("draft-b", spec("B", 1), null); assert.equal(t.s.aim.value, "draft-b"); t.s.drop("draft-a"); assert.equal(t.s.aim.value, "draft-b"); t.s.drop("draft-b"); assert.equal(t.s.aim.value, ""); });
