// The call server as its own process, with a real engine of our own behind it.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { call, caller, engine, until } from "./world.mjs";
import { MARK } from "../lib/words.mjs";

const REPORT = "We have run out of medicine in Belozu."; let door, desk;
before(async () => { door = await engine(); desk = await call(door); }); after(async () => { await desk?.close(); await door?.close(); });
const texts = async (part) => (await door.stories()).filter((e) => e.data.text.includes(part)).map((e) => e.data.text);

test("the whole way: said, read back, yes, one event in the engine, as the signed-in person", async () => {
  const c = await caller(desk.base); await c.phase("listening"); await c.act("say", REPORT); await c.phase("confirming"); assert.equal(c.view.draft, REPORT); assert.equal((await texts(REPORT)).length, 0);
  await Promise.all([c.act("yes"), c.act("yes")]); await c.phase("passed"); const p = c.view.sent[0].parts[0]; assert.equal(p.state, "passed");
  const e = (await door.stories()).filter((x) => x.data.text === REPORT); assert.equal(e.length, 1); assert.equal(e[0].chain, p.chain); assert.deepEqual([e[0].actor.role, e[0].place, e[0].source], ["supervisor", "Zemebodor/Belepim/Belozu", "capture"]);
  await c.act("hang_up"); await c.phase("over"); assert.equal((await texts(REPORT)).length, 1);
});
test("hanging up before the yes, and a closed tab: both arrive, marked", async () => {
  const a = await caller(desk.base); await a.phase("listening"); await a.act("say", "Alpha team has no medicine in Belozu"); await a.phase("confirming"); await a.act("hang_up"); await a.phase("over"); assert.deepEqual(await texts("Alpha team"), [`${MARK}Alpha team has no medicine in Belozu`]);
  const quick = await call(door, { CALL_LOST_MS: "300" }); try { const b = await caller(quick.base); await b.phase("listening"); await b.act("say", "Bravo team has no medicine in Belozu"); await b.phase("confirming"); b.drop(); await until(async () => (await texts("Bravo team")).length); assert.deepEqual(await texts("Bravo team"), [`${MARK}Bravo team has no medicine in Belozu`]); } finally { await quick.close(); }
});
test("somebody who types with the desk is in a call, too: a release waits for them", async () => {
  const own = await call(door), idle = async () => (await (await fetch(`${own.base}/api/desk`)).json()).idle; try { assert.equal(await idle(), true); const c = await caller(own.base, { typing: true }); await c.phase("listening"); assert.equal(await idle(), false); await c.act("hang_up"); await c.phase("over"); assert.equal(await idle(), true); } finally { await own.close(); }
});
test("the engine answers 503: said plainly, tried again with the same key, one event", async () => {
  door.refuse = true; const c = await caller(desk.base); try { await c.phase("listening"); await c.act("say", "Charlie team has no medicine in Belozu"); await c.phase("confirming"); await c.act("yes"); await c.until((v) => v.sent[0]?.parts[0].state === "not_passed"); assert.ok(!c.view.said.some((s) => s.text.startsWith("Passed on"))); await c.until((v) => v.said.some((s) => /not passed on/.test(s.text))); await c.act("hang_up"); await c.phase("over"); assert.equal((await texts("Charlie")).length, 0); } finally { door.refuse = false; }
  await c.until((v) => v.sent[0].parts[0].state === "passed"); assert.equal((await texts("Charlie")).length, 1); assert.equal(new Set(door.seen.filter((b) => b.text.includes("Charlie")).map((b) => b.key)).size, 1);
});
test("the engine's answer gets lost: sent twice, one event", async () => {
  door.lose = true; const c = await caller(desk.base); await c.phase("listening"); await c.act("say", "Delta team has no medicine in Belozu"); await c.phase("confirming"); await c.act("yes"); await c.until((v) => v.sent[0]?.parts[0].state === "not_passed"); await c.act("hang_up"); await c.phase("over"); door.lose = false;
  await c.until((v) => v.sent[0].parts[0].state === "passed"); assert.ok(door.seen.filter((b) => b.text.includes("Delta")).length >= 2); assert.equal((await texts("Delta")).length, 1);
});
test("a real model reads: the page can say so, and nobody begins or passes on before it has; with prepared answers nothing changes", async () => {
  const c = await desk.client().as("supervisor-3"), place = "Zemebodor/Belepim/Belozu", reads = async () => (await c.get("/api/desk")).json.reads, begin = (told) => c.post("/api/calls", { place, typing: true, ...(told !== undefined && { told }) });
  assert.equal(await reads(), null); const plain = await begin(); assert.equal(plain.status, 201); await c.post(`/api/calls/${plain.json.call}`, { do: "hang_up" });
  try {
    for (const [says, page] of [["model", "model"], ["silent", "unknown"]]) {
      door.answers = says; assert.equal(await reads(), page); for (const told of [undefined, false, "true"]) { const r = await begin(told); assert.deepEqual([r.status, r.json.error.code], [409, "told"]); } assert.equal((await c.post("/api/waiting", {})).status, 409);
      const r = await begin(true); assert.equal(r.status, 201); await c.post(`/api/calls/${r.json.call}`, { do: "hang_up" }); assert.equal((await c.post("/api/waiting", { told: true })).status, 200);
    }
    door.answers = "prepared"; assert.equal(await reads(), null);
  } finally { door.answers = undefined; }
});
test("four calls at once, the fifth is refused, typing still works, and calls don't mix", async () => {
  const [a, b] = await Promise.all([caller(desk.base), caller(desk.base)]); await Promise.all([a.phase("listening"), b.phase("listening")]); const more = [await caller(desk.base), await caller(desk.base)]; await Promise.all(more.map((c) => c.phase("listening"))); const x = await caller(desk.base); assert.deepEqual([x.refused.status, x.refused.json.error.code], [429, "busy"]);
  const t = await caller(desk.base, { typing: true }); await t.phase("listening"); await Promise.all([a.act("say", "Echo one Belozu"), b.act("say", "Foxtrot two Belozu"), t.act("say", "Golf three Belozu")]); await Promise.all([a, b, t].map((c) => c.phase("confirming"))); assert.deepEqual([a, b, t].map((c) => c.view.draft), ["Echo one Belozu", "Foxtrot two Belozu", "Golf three Belozu"]);
  for (const c of [a, b, t, ...more]) { await c.act("hang_up"); await c.phase("over"); } const y = await caller(desk.base); assert.ok(!y.refused); await y.act("hang_up"); await y.phase("over");
});
test("60 minutes a day are the end, also after a restart and with a damaged record", async () => {
  const s = await call(door); try { const day = new Date().toISOString().slice(0, 10), file = join(s.state, "minutes.json");
    writeFileSync(file, JSON.stringify({ day, seconds: 3570 })); const a = await caller(s.base); assert.deepEqual([a.refused.status, a.refused.json.error.code], [429, "day"]);
    writeFileSync(file, JSON.stringify({ day, seconds: 3300 })); const b = await caller(s.base); assert.equal(b.started.seconds, 300); assert.equal(JSON.parse(readFileSync(file, "utf8")).seconds, 3600); await b.act("hang_up"); await b.phase("over"); assert.ok(JSON.parse(readFileSync(file, "utf8")).seconds < 3310);
    writeFileSync(file, "nonsense"); assert.equal((await caller(s.base)).refused.json.error.code, "record"); } finally { await s.close(); }
});
test("killed in the middle of a call: the words survive and go out when the person is back", async () => {
  const s = await call(door), c = await caller(s.base); await c.phase("listening"); await c.act("say", "Hotel team has no medicine in Belozu"); await c.phase("confirming"); await s.server.stop("SIGKILL"); assert.equal((await texts("Hotel")).length, 0);
  const again = await call(door, {}, s.state); try {
    const other = await again.client().as("supervisor").catch(() => null); if (other) assert.equal((await other.get("/api/desk")).json.waiting, 0);
    const me = await again.client().as("supervisor-3"); assert.equal((await me.get("/api/desk")).json.waiting, 1);
    door.refuse = true; assert.equal((await me.post("/api/waiting", {})).json.left, 1); door.refuse = false; const r = (await me.post("/api/waiting", {})).json; assert.deepEqual([r.sent, r.left], [1, 0]); assert.deepEqual(await texts("Hotel"), [`${MARK}Hotel team has no medicine in Belozu`]); assert.equal((await me.get("/api/desk")).json.waiting, 0);
  } finally { door.refuse = false; await again.close(); }
});
test("killed after the engine took it, before we knew: still one event", async () => {
  const s = await call(door, { CALL_RETRY_MS: "60000" }), c = await caller(s.base); await c.phase("listening"); await c.act("say", "India team has no medicine in Belozu"); await c.phase("confirming"); door.lose = true; await c.act("yes"); await c.until((v) => v.sent[0]?.parts[0].state === "not_passed"); await s.server.stop("SIGKILL"); door.lose = false;
  const again = await call(door, {}, s.state); try { const me = await again.client().as("supervisor-3"), r = (await me.post("/api/waiting", {})).json; assert.equal(r.left, 0); assert.equal((await texts("India")).length, 1); } finally { await again.close(); }
});
test("an ordinary stop passes the words on first", async () => { const s = await call(door), c = await caller(s.base); await c.phase("listening"); await c.act("say", "Juliet team has no medicine in Belozu"); await c.phase("confirming"); await s.server.stop("SIGTERM"); assert.deepEqual(await texts("Juliet"), [`${MARK}Juliet team has no medicine in Belozu`]); await s.close(); });
test("long words are split, phone numbers taken out before they are shown", async () => {
  const c = await caller(desk.base); await c.phase("listening"); await c.act("say", `Kilo Belozu call me on 0801 234 5678 ${"many families are waiting here ".repeat(60)}`); await c.phase("confirming"); assert.ok(!c.view.draft.includes("5678")); await c.act("yes"); await c.until((v) => v.phase === "passed"); const n = c.view.sent[0].parts.length; assert.ok(n >= 2); assert.ok(c.view.sent[0].parts.every((p) => p.state === "passed")); assert.equal(door.seen.filter((b) => / of \d+: /.test(b.text) && b.key.startsWith(door.seen.at(-1).key.slice(0, -2))).length, n); await c.act("hang_up"); await c.phase("over");
});
test("with contract 61 the field says it, and the text carries no mark", async () => { const s = await call(door, { CALL_MARK: "field" }); try { const c = await caller(s.base); await c.phase("listening"); await c.act("say", "Lima team has no medicine in Belozu"); await c.phase("confirming"); await c.act("hang_up"); await c.phase("over"); const b = door.seen.findLast((x) => x.text.includes("Lima")); assert.deepEqual([b.text, b.confirmed], ["Lima team has no medicine in Belozu", false]); } finally { await s.close(); } });
test("not signed in, foreign place, foreign page, wrong role", async () => {
  const c = desk.client(); assert.equal((await c.post("/api/calls", { place: "Zemebodor/Belepim/Belozu" })).status, 401); await c.as("supervisor-3"); assert.equal((await c.post("/api/calls", { place: "Kelerizu" })).status, 404); assert.equal((await c.post("/api/calls", { place: "Zemebodor/Belepim/Belozu" }, { origin: "http://evil.example" })).status, 403); assert.equal((await c.post("/api/calls/nothing", { do: "yes" })).status, 404);
  await c.as("admin"); assert.equal((await c.post("/api/calls", { place: "Zemebodor/Belepim/Belozu" })).status, 403);
});
