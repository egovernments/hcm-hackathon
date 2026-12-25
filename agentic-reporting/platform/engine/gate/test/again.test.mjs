// Several people report the same shortage: the request that waits, and what comes after its answer (CONTRACT.md, 40 and 44).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { BELOZU, TRIAVIZU, people, world } from "./world.mjs";

const RULES = join(import.meta.dirname, "../rules"), DEMO = join(import.meta.dirname, "../rules-demo");
const start = (dir) => { const w = world({ rulesDir: dir }); w.balance(12); return w; };
const says = async (w, type, text, more) => { const e = w.add(type, { text }, { trust: "untrusted", actor: { kind: "person", id: "supervisor", role: "supervisor" }, ...more }); await w.rest(); return e; };
const open = (w) => w.gate.waiting(people.district).items, joined = (w, e) => w.all("rule.skipped").find((x) => x.data.again && x.data.report === e.id);
const minutes = (w, n) => w.later(n / 60), TYPES = ["report.received", "stock.reported_out"];

test("the request still waits: a new report joins it, however old it is, and the person learns where", async () => {
  for (const dir of [RULES, DEMO]) for (const type of TYPES) {
    const w = start(dir); await says(w, type, "We ran out"); const [r] = open(w); assert.ok(r);
    for (const hours of [0, 1, 30]) {
      if (hours) await w.later(hours); const e = await says(w, type, "nothing left here"), j = joined(w, e);
      assert.equal(open(w).length, 1, `${type}, ${hours} h`); assert.deepEqual(j.data.joined, { chain: r.chain, request: w.of("stock.request", "action.asked")[0].data.action_id, waiting: true }); assert.match(j.data.reason, /^A request for Belozu is already waiting\./);
      assert.ok(j.chains.includes(r.chain) && j.chains.includes(e.chain), "in both stories"); assert.doesNotMatch(JSON.stringify(j.data), /nothing left/);
    }
    assert.equal(w.of("stock.request", "action.asked").length, 1); await says(w, type, "We ran out too", { place: TRIAVIZU }); assert.equal(open(w).length, 2, "another place has its own");
  }
});
test("once it is answered or has run out: a new request 2 minutes later with the demo's rules, 12 hours after the report with the normal ones", async () => {
  for (const type of TYPES) for (const how of ["yes", "no", "expired"]) for (const [dir, before, after] of [[DEMO, 1, 1.5], [RULES, 11 * 60, 90]]) {
    const w = start(dir), name = `${type}, ${how}, ${dir === DEMO ? "demo" : "normal"}`; await says(w, type, "We ran out"); const [r] = open(w);
    if (how === "expired") { w.realLater(61); w.realLater(61); assert.equal(w.all("action.expired").length, 1); } else w.yes(open(w)[0], people.district, { yes: how === "yes" });
    await w.rest(); assert.equal(open(w).length, 0, name);
    await minutes(w, before); const e = await says(w, type, "still empty"); assert.equal(open(w).length, 0, `${name}: too early`); assert.match(joined(w, e).data.reason, /^Reported again, 1 time\.$/);
    assert.deepEqual(joined(w, e).data.joined, how === "expired" ? undefined : { chain: r.chain, request: r.action_id, waiting: false }, `${name}: leads to the request that was answered`);
    await minutes(w, after); await says(w, type, "empty again"); assert.equal(open(w).length, 1, `${name}: a new request`); assert.equal(w.of("stock.request", "action.asked").length, 2, name);
  }
});
test("a repeat of something that was never asked leads to no request", async () => {
  for (const mode of ["log_only", "ask_first"]) {
    const w = start(RULES); w.gate.setMode(mode, people.national); await says(w, "stock.reported_out", "We ran out"); const e = await says(w, "stock.reported_out", "still empty");
    assert.equal(joined(w, e).data.joined?.waiting, mode === "log_only" ? undefined : true, mode); if (mode === "log_only") assert.equal(w.all("action.asked").length, 0);
  }
});
const person = (i) => ({ trust: "untrusted", actor: { kind: "person", id: `p${i}`, role: "supervisor" } });
test("rounds for one place in an hour: 3 with the normal rules, 20 with the demo's", { timeout: 60_000 }, async () => {
  for (const [dir, whole] of [[RULES, 3], [DEMO, 20]]) {
    const w = start(dir), other = (i) => (dir === RULES ? { item: `medicine ${i}` } : {}); // the normal rules wait 12 hours, but another medicine is another matter
    for (let i = 0; i <= whole; i++) {
      const e = w.add("stock.reported_out", { text: "We ran out", ...other(i) }, person(i)); await w.rest(); const [r] = open(w);
      if (i === whole) { assert.equal(r, undefined, "one too many"); const why = w.all("limit.reached").at(-1).data; assert.ok(["rule_place", "performer"].includes(why.limit)); assert.match(why.reason, dir === RULES ? /acted on 3 reports/ : /60 actions|acted on 20 reports/); assert.ok(w.gate.unhandled(people.district).items.some((x) => x.event.id === e.id)); break; }
      assert.ok(r, `round ${i + 1}`); assert.equal(w.yes(r).type, "action.approved", `round ${i + 1}`); await w.rest(); await minutes(w, 2.2);
    }
    for (const who of ["district", "warehouse"]) assert.equal(w.sent.filter((s) => s.to.startsWith(who)).length, whole, who); assert.equal(w.of("followup.set", "action.done").length, whole);
  }
});
test("a yes that a limit doesn't let through closes the request with the reason, and the next report gets a new one", async () => {
  const w = start(RULES); for (let i = 0; i < 6; i++) { w.add("stock.reported_out", { text: "We ran out", item: `medicine ${i % 3}` }, { ...person(i), place: i < 3 ? BELOZU : TRIAVIZU }); await w.rest(); assert.equal(w.yes(open(w)[0]).type, "action.approved"); await w.rest(); }
  const late = { ...person(7), place: "Zemebodor/Belepim" }; w.add("stock.reported_out", { text: "We ran out" }, late); await w.rest(); const [r] = open(w); assert.ok(r); const no = w.yes(r);
  assert.equal(no.type, "action.refused"); assert.equal(no.data.reason, "This person already got 6 messages this hour. So this can't go out, and the request is closed. A new report leads to a new request."); assert.equal(open(w).length, 0);
  assert.equal(w.yes(r).id, no.id); const shown = w.gate.waiting(people.district).answered.find((x) => x.action_id === r.action_id); assert.equal(shown.state, "refused"); assert.equal(shown.answer.reason, no.data.reason); assert.equal(w.sent.filter((s) => s.to.startsWith("warehouse")).length, 6);
  await w.later(1.1); const e = w.add("stock.reported_out", { text: "Still nothing" }, late); await w.rest(); assert.equal(joined(w, e), undefined); assert.equal(open(w).length, 1); assert.equal(w.yes(open(w)[0]).type, "action.approved");
});
test("higher limits only while everything is simulated, and never for messages about somebody's health", async () => {
  const send = async () => ({ ok: true, id: "x" }), real = Object.fromEntries(["sms", "whatsapp", "call", "email", "hcm"].map((n) => [n, { stand_in: n !== "sms", send }]));
  assert.throws(() => world({ rulesDir: DEMO, connectors: real }), /only possible for a demo, while every connector is a stand-in or our test inbox/); assert.ok(world({ connectors: real }));
  const dir = mkdtempSync(join(tmpdir(), "gate-limits-")); for (const f of readdirSync(RULES)) writeFileSync(join(dir, f), readFileSync(join(RULES, f), "utf8"));
  for (const bad of ["messages_per_person: 21", "actions_per_agent: 61", "health: 100", "urgent: 100"]) { writeFileSync(join(dir, "limits.yaml"), bad); assert.throws(() => world({ rulesDir: dir }), /limits\.yaml/, bad); }
  const w = start(DEMO); for (let i = 0; i < 25; i++) w.add("report.received", { text: `a child vomited ${i}` }, person(i)); await w.rest(); assert.equal(w.of("message.staff", "action.done").filter((e) => e.data.health && !e.data.flood && e.data.to.role === "district").length, 20);
});
test("a request that a limit held back doesn't block the place for 12 hours in the demo", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gate-demo-")); for (const f of readdirSync(DEMO)) writeFileSync(join(dir, f), readFileSync(join(DEMO, f), "utf8").replaceAll("reports_per_hour: 20", "reports_per_hour: 1"));
  const w = start(dir); await says(w, "report.received", "We ran out"); w.yes(open(w)[0]); await w.rest(); await minutes(w, 3); await says(w, "report.received", "We ran out again"); assert.equal(open(w).length, 0); assert.match(w.all("limit.reached")[0].data.reason, /acted on 1 reports/);
  await w.later(1.1); await says(w, "report.received", "We ran out, an hour later"); assert.equal(open(w).length, 1);
});
test("the demo's rules differ from the normal ones in four values only, and the engine says that they are in use", () => {
  assert.deepEqual(readdirSync(DEMO).filter((f) => f !== "limits.yaml").sort(), readdirSync(RULES).sort()); assert.deepEqual(parse(readFileSync(join(DEMO, "limits.yaml"), "utf8")), { messages_per_person: 20, actions_per_agent: 60 });
  for (const f of readdirSync(RULES)) assert.equal(readFileSync(join(DEMO, f), "utf8").replace(/^# FOR THE DEMO ENGINE ONLY.*\n/, "").replace(/^# and 20 reports.*\n/m, "").replaceAll(", after_answer_minutes: 2 }\n  reports_per_hour: 20", " }"), readFileSync(join(RULES, f), "utf8"), f);
  assert.deepEqual(start(DEMO).gate.status().demo_rules, ["stock-out-reported", "message-about-shortage"].map((rule) => ({ rule, after_answer_minutes: 2, reports_per_hour: 20 }))); assert.deepEqual(start(DEMO).gate.status().demo_limits, { messages_per_person: 20, actions_per_agent: 60 }); for (const k of ["demo_rules", "demo_limits"]) assert.equal(start(RULES).gate.status()[k], undefined);
});
test("the engine says whether everything it sends is simulated", () => {
  const send = async () => ({ ok: true, id: "x" }), lines = (sms) => Object.fromEntries(["sms", "whatsapp", "call", "email", "hcm"].map((n) => [n, { stand_in: n === "sms" ? sms : true, send }]));
  assert.equal(start(DEMO).gate.status().simulated, true); for (const real of [false, undefined]) assert.equal(world({ connectors: lines(real) }).gate.status().simulated, false);
});
