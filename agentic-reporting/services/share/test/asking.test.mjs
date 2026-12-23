// Typed numbers: the writer is asked before they go to somebody who sees less. And what a copy with other data says in its messages.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setup } from "./helpers.mjs";
import { SETTINGS } from "../config.mjs";
import { email, mayQuote, whatsapp } from "../message.mjs";
import { typedNumbers } from "../said.mjs";

const part = { id: "a", title: "Visits", show: "kpi", query: { kind: "value", measure: "tasks" } }, NOTE = "Belozu reached 81 of its children", daily = { type: "daily", time: "07:00" };
const asked = (x, ...texts) => { assert.equal(x.status, 422, JSON.stringify(x.body).slice(0, 300)); assert.equal(x.body.error.code, "TYPED_NUMBERS"); assert.deepEqual(x.body.error.texts.map((t) => t.text), texts); return x.body.error.texts.map((t) => t.at); };
const fine = (x, status = 200) => { assert.equal(x.status, status, JSON.stringify(x.body).slice(0, 300)); return x.body; };
const put = (t, who, r, note, more = {}) => t.call(who, "PUT", `/reports/${r.id}`, { spec: { ...r.spec, sections: [{ ...part, note }] }, baseVersion: r.version, ...more });

test("one rule for every interface: typed, new or changed, and not ours", () => {
  const s = { title: "SMC 2026", subtitle: "81 of 100", sections: [{ ...part, title: "Top 5", note: NOTE }, { ...part, id: "b", title: "Top 7", auto: false, note: "Lower in cycle 3" }] };
  assert.deepEqual(typedNumbers(s).map((x) => x.at), ["subtitle", "a.note", "b.title"]);
  assert.deepEqual(typedNumbers(s, { before: s }), []); assert.deepEqual(typedNumbers(s, { before: s, message: "Only 12 left" }), [{ at: "message", text: "Only 12 left" }]);
  assert.deepEqual(typedNumbers(s, { ours: (t) => t === NOTE }).map((x) => x.at), ["subtitle", "b.title"]);
});
test("saving: asked only once somebody who sees less can read it, and only about what is new", async () => {
  const t = await setup(); try {
    let r = await t.make("state", { sections: [part] }); r = fine(await put(t, "state", r, NOTE)).report; // nobody else reads it
    asked(await t.call("state", "POST", "/shares", { reportId: r.id, channel: "app", with: [{ person: "district" }] }), NOTE);
    fine(await t.call("state", "POST", "/shares", { reportId: r.id, channel: "app", with: [{ person: "district" }], typedOk: [NOTE] }), 201);
    r = fine(await t.call("state", "PUT", `/reports/${r.id}`, { spec: { ...r.spec, title: "Another name" }, baseVersion: r.version })).report; // the old number isn't asked about again
    const now = "Belozu reached 85 of its children"; asked(await put(t, "state", r, now), now); asked(await put(t, "state", r, now, { typedOk: [NOTE] }), now); asked(await put(t, "state", r, now, { typedOk: true }), now);
    fine(await put(t, "state", r, now, { typedOk: [now] }));
  } finally { t.stop(); }
});
test("saving: a plan's readers count, a draft's and a paused plan's don't", async () => {
  const t = await setup(); try {
    let r = await t.make("state", { sections: [part] }); const c = fine(await t.call("state", "POST", "/schedules", { reportId: r.id, when: daily, channel: "email", format: "link", to: ["role:district"], active: false }), 201).schedule;
    r = fine(await put(t, "state", r, NOTE)).report;
    asked(await t.call("state", "PATCH", `/schedules/${c.id}`, { active: true }), NOTE); fine(await t.call("state", "PATCH", `/schedules/${c.id}`, { active: true, typedOk: [NOTE] }));
    const now = "Only 12 left"; asked(await put(t, "state", r, now), now);
    fine(await t.call("state", "PATCH", `/schedules/${c.id}`, { name: "Another name" })); fine(await t.call("state", "PATCH", `/schedules/${c.id}`, { active: false }));
  } finally { t.stop(); }
});
test("sending and planning: the report's words and the message, never for oneself or somebody who sees as much", async () => {
  const t = await setup(); try {
    const r = await t.make("state", { sections: [{ ...part, note: NOTE }] }), say = "Only 12 left", send = (to, o = {}) => t.call("state", "POST", "/shares", { reportId: r.id, channel: "email", format: "link", to, ...o }), plan = (to, o = {}) => t.call("state", "POST", "/schedules", { reportId: r.id, when: daily, channel: "email", format: "link", to, ...o });
    fine(await send(["me"], { note: say }), 201); fine(await plan(["me"], { note: say }), 201);
    assert.deepEqual(asked(await send(["district"], { note: say }), NOTE, say), ["a.note", "message"]); asked(await send(["district"], { note: say, typedOk: [NOTE] }), say); asked(await plan(["district"], { note: say }), NOTE, say);
    fine(await send(["district"], { note: say, typedOk: [NOTE, say] }), 201); const c = fine(await plan(["district"], { typedOk: [NOTE] }), 201).schedule;
    asked(await t.call("state", "PATCH", `/schedules/${c.id}`, { note: say }), say); fine(await t.call("state", "PATCH", `/schedules/${c.id}`, { note: say, typedOk: [say] }));
    fine(await t.call("state", "PATCH", `/schedules/${c.id}`, { when: { ...daily, time: "08:00" } }));
    const mine = await t.make("district", { sections: [{ ...part, note: NOTE }] }); fine(await t.call("district", "POST", "/shares", { reportId: mine.id, channel: "app", with: [{ person: "state" }] }), 201);
  } finally { t.stop(); }
});
test("access for more people asks too, and the switch turns the question off", async () => {
  const t = await setup(); try {
    const r = await t.make("state", { sections: [{ ...part, note: NOTE }] }), open = (o = {}) => t.call("state", "PUT", `/reports/${r.id}/access`, { level: "everyone", ...o });
    asked(await open(), NOTE); SETTINGS.askTyped = false; fine(await open()); SETTINGS.askTyped = true; fine(await open());
  } finally { SETTINGS.askTyped = true; t.stop(); }
});
test("a copy with other data: its own label, and no figure in the message", () => {
  const m = { finding: "Belepim reached 83.5% of its target.", look: "Look first at Belozu: 50.9%.", started: null, early: null, report: { title: "Final coverage" }, reader: { role: "district" }, sender: { label: "National" }, campaign: "Cycle 4", area: "Belepim", covers: { text: "whole campaign" }, attachment: { ok: false, why: "" }, notes: [], link: "http://127.0.0.1/r/1", why: "You got this.", note: "" };
  assert.match(email(m).text, /83\.5%/); assert.match(email(m).text, /made-up data and made-up people/); assert.equal(mayQuote(m, true), m);
  SETTINGS.label = "Another data set. Totals only"; try {
    const x = email(mayQuote(m, false)), w = whatsapp(mayQuote(m, false));
    for (const s of [x.subject, x.text, x.html, w.text]) { assert.doesNotMatch(s, /83|50\.9|Belozu|made-up/); } for (const s of [x.text, x.html, w.text]) assert.match(s, /Another data set\. Totals only/);
    assert.match(x.text, /The report is ready/); assert.match(x.text, /127\.0\.0\.1\/r\/1/);
  } finally { SETTINGS.label = null; }
});
