// Email for real, into the test inbox of our made-up people: through one service on this machine, to made-up accounts, once, and nobody waits for it.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, chmodSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { emailConnector, madeUpAccounts } from "../email.mjs";
import { FACTS } from "../facts.mjs";
import { MEASURES, notReadable } from "../readable.mjs";
import { createRights } from "../rights.mjs";
import { POLICY_FILE } from "../../../access/lib/policy.mjs";
import { readFileSync } from "node:fs";
import { asked, BELOZU, people, stockAgent, world } from "./world.mjs";

const DEMO = join(import.meta.dirname, "../rules-demo"), D = "Zemebodor/Belepim", dir = mkdtempSync(join(tmpdir(), "gate-email-")), KEY = "e".repeat(43), keyFile = join(dir, "engine.key"); writeFileSync(keyFile, KEY, { mode: 0o600 });
const list = (people, more = {}) => { const f = join(dir, `${Math.random()}.json`); writeFileSync(f, JSON.stringify({ madeUpPeople: true, people, ...more })); return f; };
const person = (username, role, area, more = {}) => ({ username, name: username, roles: [role], areas: [area], ...more });
const ACCOUNTS = list([person("national", "national", "*"), person("state", "state", "Zemebodor"), person("district", "district", D), person("district-old", "district", D, { broken: true }), person("supervisor-belozu", "supervisor", `${D}/Belozu`)]), accountOf = madeUpAccounts(ACCOUNTS);
/** Stands in for share: takes emails, or does what `does` says. */
async function share(t, does) {
  const got = [], srv = createServer((q, r) => { let b = ""; q.on("data", (x) => (b += x)); q.on("end", () => { got.push({ path: q.url, key: q.headers.authorization, ...JSON.parse(b) }); const [status, x] = (does ?? (() => [201, { result: "sent", stays: "test inbox" }]))(got.at(-1)) ?? []; if (status) { r.writeHead(status, { "content-type": "application/json" }); r.end(JSON.stringify(x)); } }); });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok)); const stop = () => new Promise((ok) => { srv.close(ok); srv.closeAllConnections(); }); t.after(stop); return { got, stop, at: `http://127.0.0.1:${srv.address().port}` };
}
const email = (s, more = {}) => emailConnector({ at: s.at, keyFile, accountOf, ...more });
/** Up to a finished message to the district officer, whose own channel is WhatsApp. */
const done = async (o) => { const w = await asked(o); w.yes(w.request()); await w.rest(); return w; };
const toDistrict = (w) => ["action.done", "action.failed", "action.unsure"].flatMap((t) => w.all(t)).filter((e) => e.data.to?.role === "district");

test("off, everything is as before: nothing connects, no second delivery, no new words in the log", async () => {
  const w = await done({}); assert.ok(toDistrict(w).length); assert.ok(toDistrict(w).every((e) => !("also" in e.data))); assert.deepEqual([w.gate.status().simulated, w.gate.status().channels.email], [true, "preview"]);
});
test("the district officer gets the same message by WhatsApp, only shown, and by email; one action, one result, one request", async (t) => {
  const s = await share(t), plain = await done({}), w = await done({ email: email(s) });
  for (const type of ["action.started", "action.done", "action.asked", "action.refused"]) assert.equal(w.all(type).length, plain.all(type).length, `${type}: as many as without email`);
  const ends = toDistrict(w); assert.ok(ends.length); assert.equal(s.got.length, ends.length); assert.equal(new Set(s.got.map((m) => m.id)).size, s.got.length);
  for (const e of ends) { assert.deepEqual([e.type, e.data.also.map((x) => [x.connector, x.result])], ["action.done", [["email", "done"]]]); const m = s.got.find((x) => e.data.also[0].receipt === `email ${x.id}`.slice(0, 80)); assert.deepEqual([m.path, m.key, m.to, m.role, m.place, m.stays], ["/mail/from-engine", `Service ${KEY}`, "district", "district", D, "test inbox"]); assert.equal(m.text, w.sent.find((x) => x.connector === "whatsapp" && x.key === m.id).body); }
  assert.deepEqual([w.gate.status().simulated, w.gate.status().nobody_real, w.gate.status().channels], [false, true, { sms: "preview", whatsapp: "preview", call: "preview", email: "test_inbox", hcm: "preview" }]);
});
test("a restart, also in the middle of a sending, never sends the same email again", async (t) => {
  const later = (w, line) => world({ core: Object.assign(Object.create(w.core), { subscribe() {} }), sent: w.sent, mode: null, email: line }), rest = async (v) => { v.gate.tick(); await v.gate.idle(); await v.rest(); };
  const s = await share(t), w = await done({ email: email(s) }), n = s.got.length; assert.ok(n); await rest(later(w, email(s))); assert.equal(s.got.length, n, "after the end");
  const mute = await share(t, () => null), m = await asked({ email: email(mute, { limit: 6000 }), sendLimitMs: 6000 }); m.yes(m.request()); for (let i = 0; i < 200 && !mute.got.length; i++) await new Promise((r) => setTimeout(r, 20)); assert.ok(mute.got.length); const had = mute.got.length;
  const v = later(m, email(s)); v.gate.tick(); await v.gate.idle(); assert.equal(s.got.length, n, "the new gate asks nobody again"); assert.equal(mute.got.length, had); assert.ok(m.all("action.unsure").length, "it says that nobody knows"); await mute.stop();
});
test("the service away, refusing or silent: said in the log, and nobody waits for it", async (t) => {
  const s = await share(t); await s.stop(); const gone = await done({ email: email(s) }); assert.ok(toDistrict(gone).every((e) => e.type === "action.done" && e.data.also[0].result === "failed" && /couldn't be reached/.test(e.data.also[0].reason)));
  const no = await share(t, () => [422, { error: { code: "NOBODY" } }]), refused = await done({ email: email(no) }); assert.match(toDistrict(refused)[0].data.also[0].reason, /no made-up account/);
  const mute = await share(t, () => null), w = await asked({ email: email(mute, { limit: 1500 }), sendLimitMs: 2000 }); const from = Date.now(); w.yes(w.request()); w.balance(300); await w.core.subscriptions.idle(); assert.ok(Date.now() - from < 1400, "events go on while the email is open"); await w.rest(); assert.ok(toDistrict(w).some((e) => e.type === "action.done" && e.data.also[0].result === "unsure")); const n = mute.got.length; await w.later(1); assert.equal(new Set(mute.got.map((m) => m.id)).size, mute.got.length, "unsure is never sent again"); assert.ok(mute.got.length >= n);
});
test("an answer that isn't clear counts as unsure, never as sent", async (t) => {
  const line = (x) => share(t, () => x).then((s) => email(s).send({ key: "act_x", to: `district@${D}`, body: "x", place: D })); for (const x of [[500, {}], [200, {}], [201, { result: "sent" }], [201, { result: "unsure", stays: "test inbox" }], [503, { error: { code: "ELSE" } }]]) await assert.rejects(line(x), /without saying/);
  assert.equal((await line([201, { result: "failed", stays: "test inbox" }])).ok, false); assert.equal((await line([401, {}])).ok, false); assert.equal((await line([200, { result: "sent", stays: "test inbox" }])).ok, true);
});
test("only our own service on this machine: checked at the start, and again before every sending", async (t) => {
  const s = await share(t), bad = ["http://127.0.0.1:25", "http://127.0.0.1:587", "http://127.0.0.1", "https://mail.example.net", "http://example.org:8515", "http://other-machine:8515", "http://127.0.0.1:8515/else", "http://a:b@127.0.0.1:8515", "http://127.0.0.1.example.org:8515", "nothing"];
  for (const at of bad) { assert.throws(() => world({ email: email({ at }) }), /only go through our own service/, at); const line = email(s); world({ email: line }); line.at = at; assert.deepEqual(await line.send({ key: "act_x", to: `district@${D}`, body: "x" }), { ok: false, reason: "Email may only go through our own service on this machine. Nothing was sent." }); } assert.equal(s.got.length, 0);
});
test("only made-up accounts, found by their post: checked at the start, and again before every sending", async (t) => {
  const s = await share(t), line = email(s), send = (to) => line.send({ key: "act_x", to, body: "x" }); for (const to of ["warehouse@Zemebodor", `partner@${D}`, "someone@example.net", "district@example.org", `district@${D}/Belozu`, undefined]) assert.match((await send(to)).reason, /no made-up account/); 
  line.accountOf = () => ({ to: "state", role: "state", place: "Zemebodor" }); assert.match((await send(`district@${D}`)).reason, /no made-up account/, "somebody else's account"); assert.equal(s.got.length, 0);
  assert.throws(() => madeUpAccounts(list([], { madeUpPeople: undefined })), /made up/); assert.equal(madeUpAccounts(list([person("a", "state", "X"), person("b", "state", "X")]))("state@X"), null, "two with the same post: nobody"); assert.equal(accountOf(`district@${D}`).to, "district", "never the broken account");
});
test("without a key of its own, or one that others can read, nothing is asked", async (t) => {
  const s = await share(t), open = join(dir, "open.key"); writeFileSync(open, KEY); chmodSync(open, 0o644); for (const keyFile of [undefined, join(dir, "none.key"), open]) assert.match((await email(s, { keyFile }).send({ key: "act_x", to: `district@${D}`, body: "x" })).reason, /isn't set up/); assert.equal(s.got.length, 0);
});
test("the demo's rules run with stand-ins and our test inbox, and with nothing else", async (t) => {
  const s = await share(t), stand = () => ({ stand_in: true, async send() { return { ok: true, id: "x" }; } }), real = { stand_in: false, async send() { return { ok: true }; } }, lines = (x) => ({ sms: stand(), whatsapp: stand(), call: stand(), email: stand(), hcm: stand(), ...x }), go = (x, mail) => world({ rulesDir: DEMO, connectors: lines(x), email: mail });
  assert.equal(go({}, email(s)).gate.status().nobody_real, true); for (const n of ["sms", "whatsapp", "call", "hcm"]) assert.throws(() => go({ [n]: real }, email(s)), /only possible for a demo/, n);
  for (const x of [{ email: real }, { email: { ...real, test_inbox: true } }, { sms: { ...real, test_inbox: true } }]) assert.throws(() => go(x), /only possible for a demo/); assert.throws(() => go({}, { ...real, check() {} }), /only possible for a demo/, "a provider that sends to real addresses"); assert.throws(() => go({}, real), /only possible for a demo/);
});
test("the setting: exactly one word switches it on", async () => {
  const { start } = await import("../api.mjs"); assert.equal(typeof start, "function"); const { emailFrom } = await import("../api.mjs"); for (const v of [undefined, "", "off"]) assert.equal(emailFrom({ ENGINE_EMAIL: v }), undefined); for (const v of ["on", "1", "true", "resend"]) assert.throws(() => emailFrom({ ENGINE_EMAIL: v }), /only be test-inbox or off/); assert.throws(() => emailFrom({ ENGINE_EMAIL: "test-inbox" }), /KEY_FILE/);
});

// What the recipient may read (readable.mjs). The policy is asked for the recipient, not for the agent or rule that acts.
const POLICY = readFileSync(POLICY_FILE, "utf8"), policy = (change) => { const f = join(dir, `${Math.random()}.yaml`), text = change(POLICY); assert.notEqual(text, POLICY); writeFileSync(f, text); return f; };
test("a figure the recipient may not see: no email, the reason is noted, and everything else goes on", async (t) => {
  const s = await share(t), ends = (w) => toDistrict(w).map((e) => [e.type, e.data.also[0].result, e.data.also[0].reason]);
  const file = policy((p) => p.replace("closing_stock, ", "")), w = await done({ email: email(s), policyFile: file }); assert.ok(ends(w).length); for (const e of ends(w)) assert.deepEqual(e, ["action.done", "failed", "This person may not see a figure in this message. Nothing was sent."]);
  const view = policy((p) => p.replace(/(label: Open reports and numbers\n\s+who: \[national, state, )district, /, "$1")), v = await done({ email: email(s), policyFile: view }); assert.ok(ends(v).length); for (const e of ends(v)) assert.deepEqual(e.slice(1), ["failed", "This person may not see something about this place. Nothing was sent."]);
  assert.equal(s.got.length, 0);
});
test("the policy is asked at the moment of sending; unreadable means that nothing is sent", async () => {
  const w = await done({}), a = toDistrict(w)[0].data.action_id, file = policy((p) => `${p}\n`), log = [], ctx = { ledger: { action: () => ({ proposed: w.all("action.proposed").find((e) => e.data.action_id === a) }) }, rights: createRights({ file }), say: (x) => log.push(x) };
  assert.equal(notReadable(ctx, a), null); writeFileSync(file, "nothing: [useful"); assert.match(notReadable(ctx, a), /may not see|couldn't be checked/); writeFileSync(file, POLICY.replace("closing_stock, ", "")); assert.match(notReadable(ctx, a), /figure/); writeFileSync(file, POLICY); assert.equal(notReadable(ctx, a), null);
  assert.match(notReadable({ ...ctx, rights: { claimsFor() { throw new Error("away"); } } }, a), /couldn't be checked/); assert.equal(log.length, 1);
});
test("for the recipient's own post: a partner, another district, a place below or an unknown figure get nothing", () => {
  const ask = (to, more = {}) => notReadable({ rights: createRights({}), say() {}, ledger: { limits: () => [{ event: { id: "l" }, held: [{ proposed: { data: { place: more.held ?? BELOZU } } }] }], action: () => ({ proposed: { cause: "l", campaign: "SMC 2026", data: { to, place: BELOZU, by: { kind: "agent", id: "x" }, list: "actions", pattern: "stock-out-low", facts: [{ fact: "stock.balance", place: BELOZU }], ...more } } }) } }, "act_x"), district = { role: "district", place: D };
  for (const to of [district, { role: "state", place: "Zemebodor" }, { role: "national", place: "*" }, { role: "supervisor", place: BELOZU }]) assert.equal(ask(to), null, to.role);
  for (const to of [{ role: "partner", place: "Zemebodor" }, { role: "admin", place: "*" }, { role: "warehouse", place: D }, { role: "district", place: "Zemebodor/Kelodor" }, { role: "supervisor", place: `${D}/Triavizu` }]) assert.match(ask(to), /may not see something about this place/, `${to.role} ${to.place}`);
  assert.match(ask(district, { facts: [{ fact: "something.new" }] }), /figure/); assert.match(ask(district, { facts: [{ fact: "stock.balance", place: "Zemebodor/Kelodor/Pluarambo" }] }), /figure/, "a figure of another place"); assert.match(ask(district, { pattern: "not-a-sentence" }), /couldn't be checked/);
  assert.equal(ask(district, { collected: ["a"] }), null); assert.match(ask(district, { collected: ["a"], held: "Zemebodor/Kelodor/Pluarambo" }), /place/, "a collected message that names a place outside");
});
test("a text the model wrote is never sent by email, not even after a yes", async (t) => {
  const s = await share(t), w = world({ email: email(s), agents: [stockAgent], handle: async () => ({ finding: "x", reason: "x", facts_used: ["stock.balance"], proposals: [{ action: "message.staff", role: "district", place: BELOZU, text: "The records for Belozu look strange. Please have a look." }] }) }); w.balance(12); w.says("We ran out of SPAQ"); await w.rest();
  const r = w.gate.waiting(people.district).items.find((x) => x.action.id === "message.staff"); assert.ok(r, "it waits for a yes"); w.yes(r); await w.rest(); const e = toDistrict(w).find((x) => /look strange/.test(x.data.text)); assert.equal(e.type, "action.done"); assert.match(e.data.also[0].reason, /The model wrote this text/); assert.ok(s.got.every((m) => !/look strange/.test(m.text)));
});
test("every fact has its name in the policy, or is about the engine's own work", () => {
  assert.deepEqual(Object.keys(MEASURES).sort(), Object.keys(FACTS).sort()); const r = createRights({}), who = r.claimsFor({ id: "x", role: "national", place: "*" }); for (const [f, m] of Object.entries(MEASURES)) if (m) assert.equal(r.maySee(who, m, BELOZU).ok, true, f); assert.equal(r.maySee(who, "nothing", BELOZU).ok, false);
});
test("a message about somebody's health isn't lost when its email may not go out: it stands on the page, for the district and one boss up", async (t) => {
  const s = await share(t), file = policy((p) => p.replace("keys: [side_effects, ", "keys: [")), judge = async (q) => (/health/.test(q) ? "yes" : "no"), tell = async (o, by) => { const w = world({ email: email(s), judge, ...o }); const e = w.says("a child is vomiting", by); await w.rest(); return { w, e, told: ["action.done", "action.failed"].flatMap((x) => w.all(x)).filter((x) => x.data.health && x.data.action === "message.staff") }; };
  const top = (w, who) => w.gate.unhandled(who).items.filter((x) => x.health).map((x) => [x.event.id, x.responsible.role]);
  const boss = { actor: { kind: "person", id: "district", role: "district" }, place: D };
  const { e, w, told } = await tell({ policyFile: file }); assert.equal(told.length, 1); assert.deepEqual([told[0].type, told[0].data.connector, told[0].data.also[0].result], ["action.done", "whatsapp", "failed"]); assert.match(told[0].data.also[0].reason, /may not see a figure/); assert.equal(told[0].chain, e.chain, "in the story of the report"); assert.deepEqual(top(w, people.district), [], "the district was told by WhatsApp, as before");
  const up = await tell({ policyFile: file }, boss); assert.equal(up.told.length, 1); assert.deepEqual([up.told[0].type, up.told[0].data.to.role, up.told[0].data.connector], ["action.failed", "state", "email"]); assert.match(up.told[0].data.reason, /may not see a figure/); assert.equal(up.told[0].chain, up.e.chain); assert.equal(s.got.length, 0);
  assert.deepEqual(top(up.w, people.state), [[up.e.id, "state"]], "nobody was told, so it stands at the top for the state"); assert.equal(up.w.gate.unhandled(people.state).items[0].event.id, up.e.id); assert.deepEqual(top(up.w, people.district), [], "whoever wrote it knows it");
  assert.equal((await tell({})).told[0].data.also[0].result, "done"); assert.equal((await tell({}, boss)).told[0].type, "action.done"); assert.deepEqual(s.got.map((m) => m.to), ["district", "state"]); assert.ok(s.got.every((m) => !/vomit/.test(m.text)));
});
