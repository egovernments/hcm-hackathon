import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { POLICY_FILE } from "../../../access/lib/policy.mjs";
import { CHECKED, asked, people, world } from "./world.mjs";

const code = (e) => { assert.equal(e.type, "answer.refused"); return e.data.code; };
const requests = (w) => w.sent.filter((s) => s.to.startsWith("warehouse"));

test("a yes works once, also at the same moment", async () => {
  const w = await asked(), r = w.request();
  const [a, b] = await Promise.all([w.yes(r), w.yes(r)]); assert.equal(a.type, "action.approved"); assert.equal(b.id, a.id, "the same answer gives the first result");
  assert.equal(code(w.gate.answer({ asked: r.id, who: people.district, yes: false, contents_hash: r.contents_hash })), "answered");
  await w.rest(); assert.equal(requests(w).length, 1); assert.equal(w.all("action.approved").length, 1);
});
test("wrong people, wrong contents: refused, written down, and the request stays open", async () => {
  const w = await asked(), r = w.request();
  assert.equal(code(w.yes(r, people.other)), "area"); assert.equal(code(w.yes(r, people.state)), "role"); assert.equal(code(w.yes(r, people.partner)), "role"); assert.equal(code(w.yes(r, {})), "role");
  assert.equal(code(w.yes(r, people.district, { contents_hash: "0".repeat(64) })), "changed"); assert.equal(code(w.yes(r, people.district, { yes: "true" })), "form");
  assert.equal(w.gate.answer({ asked: "ev_none", who: people.district, yes: true }), null);
  assert.equal(w.request().state, "waiting"); assert.equal(w.gate.waiting(people.other).items.length, 0); assert.equal(w.gate.waiting(people.partner).items.length, 0);
  assert.equal(w.gate.waiting(people.state).items[0].can_answer, false); await w.rest(); assert.equal(requests(w).length, 0);
  assert.equal(w.yes(r).type, "action.approved");
});
test("nobody says yes to what their own message started", async () => {
  const w = world(); w.balance(12); w.says("ran out", { actor: { kind: "person", id: "district", role: "district" } }); await w.rest();
  assert.equal(w.request().can_answer, false); assert.equal(code(w.yes(w.request())), "own");
});
test("an agent never says yes, changes the mode or marks a report as seen, whatever its rights", async () => {
  const w = await asked(), r = w.request(), c = people.district.claims;
  for (const who of [{ ...c, preferred_username: "engine.stock-belepim" }, { id: "stock-belepim", claims: c }, { id: "x", claims: { ...c, preferred_username: "engine.stock-belepim" } }, { kind: "agent", claims: c }]) assert.equal(code(w.yes(r, who)), "role");
  assert.throws(() => w.gate.setMode("stopped", { ...people.national.claims, preferred_username: "engine.any" }), { code: "ROLE" }); assert.equal(w.yes(r).type, "action.approved");
});
test("no answer: one level up once, with a new hash, then it expires", async () => {
  const w = await asked(), r = w.request(); w.realLater(61);
  assert.equal(code(w.yes(r)), "role"); const up = w.request(people.state);
  assert.equal(up.waits_for.role, "state"); assert.equal(up.can_answer, true); assert.notEqual(up.contents_hash, r.contents_hash); assert.equal(up.id, r.id);
  assert.equal(code(w.yes(r, people.state)), "changed"); w.realLater(61);
  assert.equal(w.all("action.escalated").length, 1); assert.equal(w.all("action.expired").length, 1); assert.equal(code(w.yes(up, people.state)), "expired");
  await w.rest(); assert.equal(requests(w).length, 0);
});
test("the time is over even before the clock's next tick", async () => { const w = await asked(), r = w.request(); w.time.offset += 61 * 60_000; assert.equal(code(w.yes(r)), "expired"); });
test("the situation has changed: a yes does nothing and shows the new values", async () => {
  const w = await asked({ rules: CHECKED }), r = w.request(); w.balance(600); const e = w.yes(r);
  assert.equal(e.type, "action.refused"); assert.equal(e.data.reason, "The situation has changed."); assert.equal(e.data.changed.find((f) => f.fact === "stock.balance").value, 600);
  assert.equal(w.gate.request(r.id, people.district).state, "refused"); await w.rest(); assert.equal(requests(w).length, 0);
});
test("a fact that is too old by now also stops a yes", async () => { const w = await asked({ rules: CHECKED }), r = w.request(); w.core.setClock({ at: "2026-07-17T09:00:00Z" }); assert.equal(w.yes(r).type, "action.refused"); });
test("a yes to an unsure action works although the figure is missing, and not once the rule holds", async () => {
  const w = world({ mode: "ask_first", rules: CHECKED }); w.says("ran out"); await w.rest(); assert.equal(w.yes(w.request()).type, "action.approved"); await w.rest(); assert.equal(w.sent.length, 1);
  const v = world({ mode: "ask_first", rules: CHECKED }); v.says("ran out"); await v.rest(); const r = v.request(); v.balance(12);
  assert.equal(v.yes(r).type, "action.refused"); await v.rest(); assert.equal(v.sent.length, 0);
  assert.ok(v.gate.waiting(people.district).items.some((x) => x.action.id === "stock.request"), "the rule was checked afresh");
});
test("rights that were taken away between asking and acting", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gate-policy-")), file = join(dir, "policy.yaml"); cpSync(POLICY_FILE, file); chmodSync(file, 0o600);
  const w = await asked({ policyFile: file }), r = w.request(), text = readFileSync(file, "utf8");
  writeFileSync(file, text.replace(/(share_by_message:\n\s+label: [^\n]+\n\s+who: )\[national, state, district, analyst\]\n\s+only: [^\n]+/, "$1[national, state]")); assert.notEqual(readFileSync(file, "utf8"), text);
  assert.equal(code(w.yes(r)), "role"); assert.equal(w.gate.status().policy_problem, null); writeFileSync(file, readFileSync(POLICY_FILE, "utf8").replace(/^version: 1/m, "version: 2")); assert.match(w.gate.status().policy_problem, /restarted/); assert.equal(code(w.yes(r)), "role");
  await w.rest(); assert.equal(requests(w).length, 0);
});
test("the recipient changed after asking", async () => {
  const w = await asked(), dir = mkdtempSync(join(tmpdir(), "gate-dir-")), file = join(dir, "d.yaml");
  writeFileSync(file, readFileSync(new URL("../directory.yaml", import.meta.url), "utf8").replace("holders: {}", "holders: { warehouse@Zemebodor/Belepim: 2 }"));
  const r = w.request(), later = world({ core: w.core, sent: w.sent, directoryFile: file, mode: null, ...{ core: Object.assign(Object.create(w.core), { subscribe() {} }) } });
  assert.equal(later.yes(r).type, "action.refused"); await later.gate.idle(); assert.equal(requests(w).length, 0);
});
test("the clock set back: old requests expire, once_per starts afresh, and an old yes counts for nothing", async () => {
  const w = await asked(), r = w.request(); w.core.setClock({ at: "2026-07-14T06:00:00Z" });
  assert.equal(code(w.yes(r)), "expired"); w.gate.tick(); assert.equal(w.all("action.expired").length, 1);
  w.balance(12); w.says("ran out"); await w.rest(); assert.equal(w.gate.waiting(people.district).items.length, 1); assert.notEqual(w.request().id, r.id);
});
test("stopped: a yes is refused, the request stays; log_only asks nobody", async () => {
  const w = await asked(), r = w.request(); w.gate.setMode("stopped", people.state); assert.equal(code(w.yes(r)), "stopped");
  w.gate.setMode("normal", people.national); assert.equal(w.yes(r).type, "action.approved");
  const v = await asked({ mode: "log_only" }); assert.equal(v.sent.length, 0); assert.equal(v.gate.waiting(people.district).items.length, 0); assert.equal(v.all("action.logged_only").length, 3);
  assert.throws(() => v.gate.setMode("normal", people.district), { code: "ROLE" }); assert.throws(() => v.gate.setMode("fast", people.national), { code: "MODE" });
});
test("unsure: a person settles it, and asking again is a new request that needs a yes", async () => {
  let broken = true; const w = await asked({ send: () => { if (broken) throw new Error("line cut"); return { ok: true }; } });
  const first = w.gate.waiting(people.district).items.find((x) => x.kind === "unsure"); assert.equal(first.action.id, "message.staff"); assert.equal(first.can_answer, true);
  assert.equal(w.gate.settle({ asked: first.id, who: people.other, result: "arrived" }).data.code, "area");
  assert.equal(w.gate.askAgain({ asked: first.id, who: people.district, contents_hash: first.contents_hash }).data.code, "answered");
  assert.equal(w.gate.settle({ asked: first.id, who: people.district, result: "not_arrived" }).type, "action.settled");
  assert.equal(w.gate.settle({ asked: first.id, who: people.district, result: "arrived" }).data.code, "answered");
  broken = false; const n = w.sent.length, again = w.gate.askAgain({ asked: first.id, who: people.district, contents_hash: first.contents_hash });
  assert.equal(again.type, "action.asked"); assert.equal(w.gate.askAgain({ asked: first.id, who: people.district, contents_hash: first.contents_hash }).id, again.id);
  await w.rest(); assert.equal(w.sent.length, n); const r = w.gate.request(again.id, people.district); assert.equal(r.text, first.text); assert.equal(r.again_of, first.action_id);
  assert.equal(w.yes(r).type, "action.approved"); await w.rest(); assert.equal(w.sent.length, n + 1);
});
test("a full hour for the recipient: the yes is refused in plain words, and the request is closed", async () => {
  const w = world({ rules: `- { id: to-boss, title: t, when: { type: stock.level }, handle: none, as: { role: district, place: event.district }, text: "Stock at {place}.", actions: [{ do: message.staff, to: agent.reports_to, level: ask }] }` });
  const places = ["Zemebodor/Belepim/Belozu", "Zemebodor/Belepim/Triavizu", "Zemebodor/Belepim"]; for (const place of places) for (let i = 0; i < 3; i++) w.balance(i, { place }); await w.rest();
  const open = w.gate.waiting(people.district).items; assert.equal(open.length, 9);
  const out = open.map((r) => w.yes(r)); assert.deepEqual(out.map((e) => e.type), [...Array(6).fill("action.approved"), ...Array(3).fill("action.refused")]);
  assert.equal(out[8].data.reason, "This person already got 6 messages this hour. So this can't go out, and the request is closed."); await w.rest(); assert.equal(w.sent.length, 6); assert.equal(w.gate.waiting(people.district).items.length, 0);
});
