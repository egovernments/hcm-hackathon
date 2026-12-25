// The one state of an open report, and that saving never overwrites somebody else's version.
import assert from "node:assert/strict"; import test from "node:test";
import * as S from "../src/report/state.ts";
import { freeTitle, keep } from "../src/report/keep.ts";
const spec = (ids, title = "R") => Object.freeze({ title, sections: Object.freeze([...ids].map((id) => Object.freeze({ id }))) }), ids = (s) => s.spec.sections.map((x) => x.id).join("");
const plan = Object.freeze({ to: ["me"], partner: false, yes: [], last: 1, when: { type: "daily", time: "07:00" }, formats: ["pdf"] });
test("undo and redo go through the same steps, and a new change ends redo", () => {
  let s = S.open(spec("abc"), plan); s = S.act(s, { op: "remove", id: "b" }); s = S.act(s, { op: "step", id: "c", by: -1 }); assert.equal(ids(s), "ca");
  s = S.undo(s); assert.equal(ids(s), "ac"); s = S.undo(s); assert.equal(ids(s), "abc"); assert.equal(S.undo(s), s, "nothing left");
  s = S.redo(S.redo(s)); assert.equal(ids(s), "ca"); s = S.act(S.undo(s), { op: "remove", id: "a" }); assert.equal(ids(s), "c"); assert.equal(S.redo(s), s);
});
test("a change that changes nothing is no step", () => { const s = S.open(spec("ab"), plan); assert.equal(S.act(s, { op: "step", id: "a", by: -1 }), s); assert.equal(S.change(s, s.spec, { last: 1 }), s); });
test("report and plan changed together go back together; later clicks on the plan stay", () => {
  let s = S.change(S.open(spec("ab"), plan), spec("abn"), { last: 7 }); s = S.setPlan(s, { formats: ["docx"] });
  s = S.undo(s); assert.deepEqual([ids(s), s.plan.last, s.plan.formats], ["ab", 1, ["docx"]]); s = S.redo(s); assert.deepEqual([ids(s), s.plan.last, s.plan.formats], ["abn", 7, ["docx"]]);
});
test("at most so many steps are kept", () => { let s = S.open(spec("a"), plan); for (let i = 0; i < S.STEPS + 9; i++) s = S.act(s, { op: "add", part: { id: "n" + i }, before: null }); assert.equal(s.past.length, S.STEPS); });
test("a removed part is no longer chosen", () => { let s = S.pick(S.open(spec("ab"), plan), "b"); assert.equal(s.sel, "b"); s = S.act(s, { op: "remove", id: "b" }); assert.equal(s.sel, null); assert.equal(S.pick(s, "gone").sel, null); });
test("what was changed while saving is still unsaved", () => {
  let s = S.act(S.open(spec("ab"), plan), { op: "remove", id: "a" }); const sent = { spec: s.spec, plan: s.plan }; s = S.act(s, { op: "remove", id: "b" });
  s = S.keptAs(s, { id: "r_1", version: 2 }, sent); assert.equal(S.unsaved(s), true); assert.equal(S.unsaved(S.undo(s)), false, "back at what was saved"); assert.equal(S.undo(s).saved.version, 2);
});
const store = (version) => { const did = []; return { did, put: async (id, x, base) => { did.push(["put", id, base]); if (base !== version) throw Object.assign(new Error("Someone saved this"), { status: 409, code: "CHANGED_SINCE" }); return { id, version: version + 1 }; }, post: async (x) => { did.push(["post", x.title]); return { id: "r_new", version: 1 }; } }; };
test("saving over the version one started from", async () => { const t = store(3), o = await keep(t, spec("a"), { id: "r_1", version: 3 }); assert.deepEqual(o, { saved: { id: "r_1", version: 4 }, beside: false, title: "R" }); });
test("somebody saved in between: theirs stays, one's own is kept beside it", async () => {
  const t = store(4), mine = spec("a"), o = await keep(t, mine, { id: "r_1", version: 3 }, ["R", "R (2)"]); assert.deepEqual(o, { saved: { id: "r_new", version: 1 }, beside: true, title: "R (3)" }); assert.deepEqual(t.did, [["put", "r_1", 3], ["post", "R (3)"]]); assert.equal(mine.title, "R");
});
test("any other refusal is passed on, and nothing is made", async () => { const t = store(1); t.put = async () => { throw Object.assign(new Error("No"), { status: 409, code: "BEING_SENT" }); }; await assert.rejects(keep(t, spec("a"), { id: "r_1", version: 1 }), /No/); assert.deepEqual(t.did, []); });
test("a second draft of the same type gets its own name", async () => { const t = store(1), o = await keep(t, spec("a"), null, ["R"]); assert.equal(o.title, "R (2)"); assert.equal(freeTitle("R (2)", ["R", "R (2)"]), "R (3)"); assert.equal(freeTitle("Free", ["R"]), "Free"); });
