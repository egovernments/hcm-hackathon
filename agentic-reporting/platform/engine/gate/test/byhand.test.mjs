// A person proposes an action by hand: the same rules, permission and log as for an agent's proposal, and nobody says yes to their own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { emailFrom } from "../api.mjs";
import { BELOZU, PLUARAMBO, TRIAVIZU, asked, people, world } from "./world.mjs";

const D = "Zemebodor/Belepim", S = "Zemebodor", BOSS = { role: "district", place: D };
const as = (id, role, area, tenant = "HCMDEMO") => ({ id, claims: { tenant, preferred_username: id, realm_access: { roles: [role] }, areas: [area], campaigns: ["*"] } });
const ALL = { ...people, analyst: as("analyst", "analyst", S), admin: as("admin", "admin", "*"), foreign: as("x", "national", "*", "HCMOTHER"), agent: as("engine.stock-belepim", "district", D) };
const quiet = (o) => world({ rules: "[]", ...o }), at = { campaign: "SMC 2026" };
let n = 0; const key = () => `key-${++n}-0000`;
const message = (more) => ({ action: "message.staff", place: BELOZU, to: { role: "supervisor", place: BELOZU }, text: "Please count the boxes again.", ...more });
const stock = (more) => ({ action: "stock.request", place: BELOZU, to: { role: "warehouse", place: D }, text: "Please send 50 doses.", ...more });
const note = (action, more) => ({ action, place: BELOZU, text: "Ask about the cold box.", ...more });
const hand = (w, who, body) => w.gate.proposeByHand(ALL[who] ?? who, { key: key(), ...body }, at), check = (w, who, body) => w.gate.checkByHand(ALL[who] ?? who, body, at);
const error = (work) => { try { work(); } catch (e) { return e.code; } return "no error"; };
const types = (w) => w.core.read({ limit: 5000 }).map((e) => e.type), stand = (w, id) => w.gate.request(id, people.national);

test("who may propose what: the list, the check and the real thing say the same, for each role and action", async () => {
  const bodies = { "message.staff": message(), "call.staff": message({ action: "call.staff" }), "stock.request": stock(), "task.create": note("task.create"), "followup.set": note("followup.set", { hours: 3 }), "message.partner": message({ action: "message.partner", to: { role: "partner", place: S } }),
    "report.make": note("report.make"), "report.send": message({ action: "report.send" }), "hcm.write": note("hcm.write"), "data.delete": note("data.delete") };
  const may = { national: { "message.staff": "done", "task.create": "done", "followup.set": "done" },
    state: { "message.staff": "done", "call.staff": "waiting", "stock.request": "waiting", "task.create": "done", "followup.set": "done", "message.partner": "waiting" },
    district: { "message.staff": "done", "call.staff": "waiting", "stock.request": "waiting", "task.create": "done", "followup.set": "done" },
    supervisor: { "task.create": "done", "followup.set": "done" }, analyst: { "message.staff": "done", "task.create": "done" } };
  for (const [who, can] of Object.entries(may)) {
    assert.deepEqual(quiet().gate.canPropose(ALL[who]).actions.map((a) => a.id), Object.keys(can), who);
    for (const [action, given] of Object.entries(bodies)) {
      const body = { ...given };
      if (who === "supervisor" && body.to?.role === who) body.to = BOSS;
      const w = quiet(), before = types(w).length, c = check(w, who, body); assert.equal(types(w).length, before, "the check writes nothing");
      const first = hand(w, who, { ...body, key: "one-key-000" }); await w.rest(); const r = hand(w, who, { ...body, key: "one-key-000" }), name = `${who} ${action}`;
      assert.equal(r.state, can[action] ?? "refused", `${name}: ${r.reason}`); assert.equal(c.level, { done: "act", waiting: "ask" }[can[action]] ?? "never", name); assert.equal(first.reason, c.reason, name); assert.deepEqual(first.waits_for, c.waits_for, name); assert.ok(first.reason, name);
      const made = w.all("proposal.made"), proposed = w.all("action.proposed"); assert.deepEqual([made.length, proposed.length], [1, 1], `${name}: refused or not, it stands in the log`);
      assert.deepEqual([made[0].source, made[0].trust, made[0].actor.kind, proposed[0].actor.kind, proposed[0].cause], ["by-hand", "untrusted", "person", "person", made[0].id]); assert.equal(made[0].data.proposed_by.role, who);
      for (const e of w.core.read({ chain: made[0].chain, limit: 100 }).filter((x) => x.type.startsWith("action."))) { assert.deepEqual(e.data.proposed_by, made[0].data.proposed_by, `${name} ${e.type}`); assert.equal(e.data.agent_name, undefined); }
      if (!can[action]) assert.equal(w.all("action.started").length + w.sent.length, 0, name);
    }
  }
});
test("no access, another area, another organisation, an agent's account: an error, and nothing in the log", () => {
  const w = quiet(), before = types(w).length;
  for (const who of ["partner", "admin", "foreign", "agent"]) { assert.deepEqual(w.gate.canPropose(ALL[who]), { actions: [] }, who); assert.equal(error(() => hand(w, who, message())), "role", who); assert.equal(error(() => check(w, who, message())), "role", who); }
  for (const [who, place] of [["other", BELOZU], ["district", PLUARAMBO], ["supervisor", TRIAVIZU], ["district", "Nowhere"], ["district", S]]) assert.equal(error(() => hand(w, who, note("task.create", { place }))), "place", `${who} ${place}`);
  const wrong = [message({ text: " " }), message({ text: "x".repeat(481) }), message({ to: undefined }), message({ to: { ...BOSS } }), message({ level: "act" }), message({ hours: 3 }), note("followup.set", { hours: 0 }), note("hcm.write", { hours: "a child is ill" }), note("nothing"), note("toString")];
  for (const b of wrong) assert.equal(error(() => hand(w, "district", b)), "form", JSON.stringify(b).slice(0, 90)); for (const b of [null, [], "x"]) assert.equal(error(() => check(w, "district", b)), "form");
  assert.equal(error(() => w.gate.proposeByHand(people.district, message(), at)), "form", "without a key"); assert.equal(error(() => hand(w, "district", message({ chain: "ev_nothing" }))), "story");
  assert.equal(types(w).length, before);
});
test("the list holds only what then works: every recipient at every place, in the check", () => {
  for (const who of ["national", "state", "district", "supervisor", "analyst"]) { const w = quiet(); for (const a of w.gate.canPropose(ALL[who]).actions) for (const { place, to } of a.places) for (const one of to.length ? to : [undefined]) {
    const c = check(w, who, { action: a.id, place, text: "Please look at this.", ...(one && { to: { role: one.role, place: one.place } }) }); assert.ok(["ask", "act"].includes(c.level), `${who} ${a.id} ${place} ${one?.role}: ${c.reason}`); assert.ok(!one || c.sending === "preview"); } }
  const w = quiet(), to = w.gate.canPropose(people.district).actions.find((a) => a.id === "message.staff").places.find((p) => p.place === BELOZU).to.map((x) => `${x.role}@${x.place}`);
  assert.deepEqual(to, [`supervisor@${BELOZU}`, `state@${S}`, "national@*", `warehouse@${D}`], "not themself, and nobody of another ward");
  for (const b of [message({ to: { role: "supervisor", place: TRIAVIZU } }), message({ to: { role: "supervisor", place: PLUARAMBO } }), message({ to: { role: "national", place: "*" } })]) assert.notEqual(check(w, "district", b).level, "act", b.to.place);
});
test("a request waits for the next boss up; nobody says yes to their own, also in a story somebody else began", async () => {
  const w = quiet(), story = w.says("We ran out"); await w.rest();
  for (const chain of [undefined, story.chain]) {
    const r = hand(w, "district", stock({ chain })), view = stand(w, r.action_id); assert.deepEqual([r.state, r.waits_for.role, r.waits_for.place, r.sending], ["waiting", "state", S, "preview"]); assert.ok(r.expires_at); if (chain) assert.equal(r.chain, chain);
    assert.deepEqual(view.by, { person: true, role: "district", role_label: "District data officer", place: D }); assert.equal(w.gate.request(r.action_id, people.district).can_answer, false);
    const own = w.yes(view, people.district); assert.deepEqual([own.type, own.data.code], ["answer.refused", "own"]); for (const who of ["supervisor", "other", "national"]) assert.equal(w.yes(view, people[who]).type, "answer.refused", who);
    assert.equal(w.yes(view, people.state, { contents_hash: "other" }).data.code, "changed"); assert.equal(w.yes(view, people.state).type, "action.approved"); await w.rest();
    assert.equal(w.sent.filter((m) => m.to === `warehouse@${D}`).length, chain ? 2 : 1); assert.equal(stand(w, r.action_id).answer.yes, true);
  }
  const mine = hand(w, "state", stock()), view = stand(w, mine.action_id); assert.equal(w.yes(view, people.state).data.code, "own"); assert.equal(w.yes(view, people.national, { yes: false }).type, "action.rejected");
  const other = hand(w, "district", stock({ text: "Another one." })); w.realLater(61); w.realLater(61); const late = stand(w, other.action_id); assert.equal(late.state, "expired"); assert.equal(w.yes(late, people.state).type, "answer.refused"); assert.equal(hand(w, "state", stock()).state, "waiting");
});
test("the mode counts at the proposal and again at the yes", async () => {
  const w = quiet(), set = (m) => w.gate.setMode(m, people.national), state = (b) => hand(w, "district", b).state;
  set("stopped"); assert.ok(w.gate.canPropose(people.district).actions.length); assert.deepEqual(check(w, "district", message()), { level: "never", reason: "The engine is stopped, so nothing can go out." }); assert.equal(state(message()), "refused");
  assert.deepEqual(w.gate.unhandled(people.district).items.map((x) => x.why), ["stopped"]); set("log_only"); assert.equal(state(message()), "logged"); assert.equal(state(stock()), "logged");
  set("ask_first"); const r = hand(w, "district", message()); assert.deepEqual([r.state, r.waits_for.role], ["waiting", "state"]); assert.equal(hand(w, "national", message()).state, "refused", "nobody is above"); assert.equal(w.sent.length, 0);
  set("log_only"); assert.equal(w.yes(stand(w, r.action_id), people.state).data.code, "mode"); set("stopped"); assert.equal(w.yes(stand(w, r.action_id), people.state).data.code, "stopped"); set("normal"); assert.equal(w.yes(stand(w, r.action_id), people.state).type, "action.approved"); await w.rest(); assert.equal(w.sent.length, 1);
});
test("the same key has one effect, also after a restart; other contents under it are refused", async () => {
  const w = quiet(), body = { ...message(), key: "again-0001" }, a = hand(w, "district", body); await w.rest(); const b = hand(w, "district", body); assert.equal(b.action_id, a.action_id); assert.equal(b.state, "done"); assert.equal(w.sent.length, 1);
  const c = { ...stock(), key: "again-0002" }, waits = hand(w, "district", c), next = world({ rules: "[]", core: Object.assign(Object.create(w.core), { subscribe() {} }), sent: w.sent, mode: null });
  assert.equal(hand(next, "district", body).state, "done"); assert.deepEqual(hand(next, "district", c), waits); assert.equal(w.all("proposal.made").length, 2);
  for (const x of [{ text: "Other" }, { place: D }, { to: { role: "warehouse", place: D } }, { action: "call.staff" }, { chain: waits.chain }]) assert.equal(error(() => hand(next, "district", { ...body, ...x })), "key", JSON.stringify(x));
  assert.notEqual(hand(next, "state", body).action_id, a.action_id, "another person's key is another key");
  assert.equal(next.yes(stand(next, waits.action_id), people.state).type, "action.approved"); await next.rest(); assert.equal(next.sent.filter((m) => m.to.startsWith("warehouse")).length, 1);
});
test("the limits hold for people too: told at once, nothing left for later, and the check says so before", async () => {
  const w = quiet(); for (let i = 0; i < 6; i++) assert.notEqual(hand(w, "district", message({ text: `Number ${i}` })).state, "refused"); await w.rest();
  const c = check(w, "district", message()), r = hand(w, "district", message()); assert.deepEqual([c.level, r.state, r.reason], ["never", "refused", c.reason]); assert.match(r.reason, /already got 6 messages this hour\. So this doesn't go out/); assert.equal(w.all("limit.reached").length, 0); assert.equal(w.sent.length, 6);
  const v = quiet(); for (let i = 0; i < 20; i++) hand(v, "district", note("task.create", { text: `Number ${i}` })); assert.match(hand(v, "district", note("task.create")).reason, /^You already had 20 actions this hour/); assert.equal(hand(v, "state", note("task.create")).state, "done", "each person has their own");
  const s = quiet(), chain = s.says("We ran out").chain; await s.rest(); for (let i = 0; i < 10; i++) hand(s, i % 2 ? "district" : "state", note("task.create", { chain })); assert.match(hand(s, "district", note("task.create", { chain })).reason, /This story already has 10 actions/);
  const m = quiet(); for (let i = 0; i < 60; i++) hand(m, "district", note("task.create")); assert.equal(error(() => hand(m, "district", note("task.create"))), "too_many");
});
test("a link or a foreign place is refused and logged; a phone number or an address stands nowhere", async () => {
  const w = quiet(); for (const text of ["See www.example.org", "Ask the people in Pluarambo"]) { const r = hand(w, "district", message({ text })); assert.equal(r.state, "refused"); assert.match(r.reason, /The text can't go out/); assert.equal(check(w, "district", message({ text })).reason, r.reason); }
  assert.equal(w.all("action.refused").length, 2); const body = { ...message({ text: "Call me:\n +234 803 555 0199 or amina@example.org" }), key: "phone-0001" }, r = hand(w, "district", body); await w.rest();
  assert.deepEqual(hand(w, "district", body).action_id, r.action_id); assert.doesNotMatch(JSON.stringify([r, w.core.read({ limit: 5000 }), w.sent, w.gate.waiting(people.state)]), /555 0199|803 555|amina@/);
});
test("what a person typed gets the health question; a clear yes tells the boss, and nothing unchecked gets lost", async () => {
  for (const [who, text, judge, heard] of [["supervisor", "A child vomited after the dose", async () => "no", BOSS.role], ["district", "A child vomited after the dose", async () => "no", "state"], ["supervisor", "He looks strange", async (q) => (/health/.test(q) ? "yes" : "no"), BOSS.role], ["supervisor", "Bring the ladder", async () => "no", null]]) {
    const asked = [], w = world({ judge: async (q, ...x) => { asked.push(JSON.stringify([q, ...x])); return judge(q); } }); hand(w, who, note("task.create", { text })); await w.rest();
    const told = w.of("message.staff", "action.done").filter((e) => e.data.health); assert.deepEqual(told.map((e) => e.data.to.role), heard ? [heard] : [], `${who}: ${text}`); assert.ok(asked.every((q) => !q.includes("District data officer")));
    assert.ok(told.every((e) => !e.data.text.includes(text))); assert.equal(w.gate.unhandled(people.district).items.length, 0); assert.equal(w.all("rule.matched").filter((e) => !/health/.test(e.data.rule)).length, 0, "no ordinary rule acts on it");
  }
  const stopped = world({ mode: "stopped" }); hand(stopped, "supervisor", note("task.create")); await stopped.rest(); assert.equal(stopped.gate.unhandled(people.district).items[0].why, "stopped");
  const refused = world(); hand(refused, "supervisor", message({ to: BOSS })); await refused.rest(); assert.equal(refused.gate.unhandled(people.district).items.length, 0, "only refused: whoever wrote it knows at once");
});
test("a typed text never goes out by email: said before, and not offered; the district officer's copy says why", async () => {
  const mail = [], email = { stand_in: false, test_inbox: true, check() {}, async send(m) { mail.push(m); return { ok: true, id: "m" }; } }, w = quiet({ email });
  const list = w.gate.canPropose(people.district).actions, c = check(w, "district", message({ to: { role: "state", place: S } })); assert.equal(c.level, "never"); assert.match(c.reason, /only be reached by email/);
  assert.ok(list.filter((a) => a.id !== "call.staff").every((a) => a.places.every((p) => p.to.every((x) => !["state", "national", "partner"].includes(x.role))))); assert.ok(!w.gate.canPropose(people.state).actions.some((a) => a.id === "message.partner"));
  assert.equal(hand(w, "district", message({ to: { role: "state", place: S } })).state, "refused"); const r = hand(w, "state", { ...message({ to: BOSS }), key: "mail-0001" }); await w.rest(); assert.equal(mail.length, 0);
  const done = w.all("action.done").find((e) => e.data.action_id === r.action_id); assert.equal(done.data.connector, "whatsapp"); assert.equal(done.data.also[0].result, "failed"); assert.match(done.data.also[0].reason, /A person typed this text/); assert.equal(emailFrom({}), undefined);
});
test("the policy is asked again at the yes, for whoever proposed it", async () => {
  const { mkdtempSync, cpSync, chmodSync, readFileSync, writeFileSync, realpathSync } = await import("node:fs"), { tmpdir } = await import("node:os"), { POLICY_FILE } = await import("../../../access/lib/policy.mjs");
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "gate-byhand-"))), file = join(dir, "policy.yaml"); cpSync(realpathSync(POLICY_FILE), file); assert.equal(realpathSync(file), file); chmodSync(file, 0o600);
  const w = quiet({ policyFile: file }), r = hand(w, "district", stock()), text = readFileSync(file, "utf8"), less = text.replace(/(share_by_message:\n.*\n\s+who: \[national, state), district(.*\n\s+only: \{) district: "[^"]*",/, "$1$2"); assert.notEqual(less, text);
  writeFileSync(file, less); const no = w.yes(stand(w, r.action_id), people.state); assert.equal(no.type, "action.refused"); assert.match(no.data.reason, /no longer allowed/); await w.rest(); assert.equal(w.sent.length, 0);
});
test("a follow-up by hand reminds whoever set it, in its own words, and says nothing about medicine", async () => {
  for (const who of ["supervisor", "district", "state", "national"]) {
    const w = world(); assert.equal(hand(w, who, note("followup.set", { hours: 3, text: "Look at the cold box." })).state, "done"); await w.later(2); assert.equal(w.all("follow_up.due").length, 0); await w.later(1.1); await w.later(5); assert.equal(w.all("follow_up.due").length, 1);
    const sent = w.of("message.staff", "action.done"); assert.deepEqual(sent.map((e) => [e.data.to.role, e.data.text]), [[who, "You wanted to look at Belozu again. The time has come."]], who); assert.equal(w.all("rule.matched").filter((e) => e.data.event_type === "follow_up.due").length, 0);
  }
  const w = world({ mode: "ask_first" }), r = hand(w, "district", note("followup.set", { hours: 1 })); w.yes(stand(w, r.action_id), people.state); await w.rest(); await w.later(1.1); const [ask] = w.gate.waiting(people.state).items; assert.equal(ask.can_answer, true); assert.equal(w.yes(ask, people.state).type, "action.approved"); await w.rest(); assert.equal(w.sent.length, 1);
});
test("closing by hand: only in a story with something open there; a rule leaves alone what a person set for themself", async () => {
  const w = await asked(), chain = w.request().chain, close = (o) => w.gate.canPropose(people.district, o).actions.some((a) => a.id === "followup.close"); w.yes(w.request()); await w.rest(); const set = hand(w, "district", note("followup.set", { chain, hours: 40 }));
  assert.deepEqual([close(), close({ chain }), close({ chain: "ev_x" }), w.gate.canPropose(people.other, { chain }).actions.some((a) => a.id === "followup.close")], [false, true, false, false]); assert.equal(set.state, "done");
  assert.equal(error(() => hand(w, "district", note("followup.close"))), "story"); assert.equal(error(() => hand(w, "district", note("followup.close", { chain, place: TRIAVIZU }))), "story"); assert.equal(error(() => hand(w, "other", note("followup.close", { chain, place: PLUARAMBO }))), "story");
  const sent = w.of("stock.request", "action.done")[0]; w.add("reply.received", { text: "It has arrived", action_id: sent.data.action_id }, { cause: sent.id, trust: "untrusted", actor: { kind: "person", id: "supervisor", role: "supervisor" } }); await w.rest();
  const mine = (e) => e.data.follow_up === set.action_id; assert.ok(w.all("follow_up.closed").length); assert.ok(!w.all("follow_up.closed").some(mine)); assert.equal(hand(w, "district", note("followup.close", { chain })).state, "done"); assert.ok(w.all("follow_up.closed").some(mine)); assert.equal(close({ chain }), false);
});
test("a log that can't be trusted: nothing is proposed", () => {
  let bad = false; const w = quiet({ guard: (core) => Object.assign(Object.create(core), { trustworthy: () => (bad ? { ok: false, reason: "The event log is damaged." } : core.trustworthy()) }) });
  assert.equal(hand(w, "district", message()).state, "started"); bad = true; const before = types(w).length;
  assert.equal(error(() => hand(w, "district", message())), "stopped"); assert.equal(check(w, "district", message()).level, "never"); assert.equal(types(w).length, before);
});
