// Emails from the event engine: only to the one person who holds the post, only once, only into the test inbox, and only with the engine's own key.
import test from "node:test";
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadOutgoing } from "../outgoing.mjs";
import { makeMailer } from "../mail.mjs";
import { setup } from "./helpers.mjs";

const T = "HCMDEMO", KEYS = { engine: "e".repeat(43), bridge: "b".repeat(43), chat: "c".repeat(43) };
const PEOPLE = { national: ["*"], state: ["Zemebodor"], district: ["Zemebodor/Belepim"], "district-2": ["Zemebodor/Kelodor"], supervisor: ["Zemebodor/Belepim/Triavizu"], partner: ["Zemebodor"], admin: [] };
async function start(t, over = {}) {
  const now = Object.entries(PEOPLE).map(([username, areas]) => ({ tenant: T, dataTenant: "ng.state", sub: `${username}-sub`, username, email: `${username}@example.org`, roles: [username.replace(/-\d$/, "")], areas, campaigns: ["*"] }));
  const w = { down: false }, need = () => { if (w.down) throw new Error("Keycloak is away"); }, people = async () => { need(); return structuredClone(now); }; people.one = async (_, sub) => { need(); return structuredClone(now.find((p) => p.sub === sub) ?? null); };
  const verify = async (tok) => { const p = now.find((x) => x.username === tok); return { ...structuredClone(p), displayName: p.username }; };
  const dir = process.env.TMPDIR ?? "/tmp", file = (n) => join(dir, `fe-${n}-${process.pid}-${Math.random().toString(36).slice(2)}.key`), files = Object.fromEntries(Object.keys(KEYS).map((n) => [n, file(n)]));
  for (const [n, f] of Object.entries(files)) writeFileSync(f, KEYS[n], { mode: 0o600 }); t.after(() => Object.values(files).forEach((f) => rmSync(f, { force: true })));
  const s = await setup({ signIn: "both", verify, people, app: undefined, engineKey: files.engine, bridgeKey: files.bridge, chatKey: files.chat, ...over }); t.after(s.stop);
  const E = { id: "act_0123456789abcdef", to: "district", role: "district", place: "Zemebodor/Belepim", subject: "Campaign live: Belozu", text: "Belozu has sent no report for two days.\nPlease <call> them.", stays: "test inbox" };
  const put = async (x = {}, key = KEYS.engine, h) => { const r = await s.call(null, "POST", "/mail/from-engine", { ...E, ...x }, h ?? { authorization: `Service ${key}` }); return { status: r.status, ...r.body }; };
  return { s, w, now, put, files, E, of: (u) => now.find((p) => p.username === u) };
}
test("one email to the person who holds the post; the same id again sends nothing", async (t) => {
  const { s, put } = await start(t), first = await put(); assert.deepEqual([first.status, first.result, first.alreadyHere, first.stays], [201, "sent", false, "test inbox"]);
  assert.equal(s.sent.length, 1); const [m] = s.sent; assert.deepEqual([m.to, m.from, m.account], ["district@example.org", "Campaign live (demo)", undefined]); const [id, host] = m.messageId.split("@"); assert.match(id, /^g_[a-z0-9]{4,20}$/, "the inbox page opens only ids like this (server/inbox.mjs in the app)"); assert.equal(host, "hack-share.example.org"); assert.match(m.html, /Please &lt;call&gt; them\./); assert.match(m.html, /days\.<br>/);
  assert.deepEqual([(await put()).status, (await put({ to: "state", role: "state", place: "Zemebodor", text: "Something else" })).alreadyHere], [200, true]); assert.equal(s.sent.length, 1);
  const many = await Promise.all(Array.from({ length: 8 }, () => put({ id: "act_all-at-once" }))); assert.equal(s.sent.length, 2); assert.equal(many.filter((x) => x.status === 201).length, 1);
});
test("only the engine's key, only from here; it opens nothing else, and the other programs' keys don't open this", async (t) => {
  const { s, put, files } = await start(t); assert.deepEqual([(await put({}, "wrong")).status, (await put({}, KEYS.bridge)).status, (await put({}, KEYS.chat)).status, (await put({}, null, {})).status, (await put({}, null, { "x-demo-role": "national" })).status, (await put({}, null, { authorization: "Bearer national" })).status], [401, 401, 401, 401, 401, 401]);
  assert.equal((await s.call(null, "POST", "/audit/entries", {}, { authorization: `Service ${KEYS.engine}` })).status, 401); assert.equal((await s.call(null, "GET", "/mail", undefined, { authorization: `Service ${KEYS.engine}` })).status, 401);
  rmSync(files.engine); assert.equal((await put()).status, 401, "without the file nobody gets in"); assert.equal(s.sent.length, 0);
});
test("partners, administrators, strangers, the wrong post and addresses get nothing", async (t) => {
  const { s, put, now, of, w } = await start(t);
  for (const x of [{ to: "partner", role: "partner", place: "Zemebodor" }, { to: "partner", role: "state", place: "Zemebodor" }, { to: "admin", role: "admin", place: "*" }, { to: "admin", role: "national", place: "*" }, { to: "nobody" }, { to: "district@example.org" }, { to: "district-2" }, { role: "state" }, { place: "Zemebodor" }, { place: "Zemebodor/Kelodor" }, { stays: "anywhere" }, { stays: undefined }, { extra: 1 }, { address: "x@example.org" }, { id: "x" }, { text: "" }, { text: "x".repeat(2001) }, { subject: 5 }]) assert.equal((await put(x)).status, 422, JSON.stringify(x));
  of("district").areas = ["Zemebodor/Kelodor"]; assert.equal((await put()).status, 422, "moved since the list was read"); of("district").areas = ["Zemebodor/Belepim"];
  of("district").email = "someone@example.net"; assert.equal((await put()).status, 422, "an address that isn't made up"); of("district").email = "district@example.org";
  now.splice(now.indexOf(of("district")), 1); assert.equal((await put()).status, 422, "gone since the list was read");
  w.down = true; assert.equal((await put({ to: "state", role: "state", place: "Zemebodor" })).status, 503); assert.equal(s.sent.length, 0);
});
test("what went wrong is said, and kept: nothing is sent again by itself", async (t) => {
  let fault; const sent = [], { put } = await start(t, { mailer: { inbox: "x", testInbox: async () => true, async send(m) { sent.push(m); if (fault) throw fault; }, async find() { return null; } } });
  fault = Object.assign(new Error("x"), { code: "ESOCKET", command: "CONN" }); assert.equal((await put({ id: "act_away" })).result, "failed"); fault = Object.assign(new Error("x"), { responseCode: 550 }); assert.equal((await put({ id: "act_refused" })).result, "failed");
  fault = Object.assign(new Error("x"), { code: "ETIMEDOUT", command: "DATA" }); assert.equal((await put({ id: "act_broke" })).result, "unsure"); fault = null; assert.deepEqual([(await put({ id: "act_away" })).result, (await put({ id: "act_broke" })).result], ["failed", "unsure"]); assert.equal(sent.length, 3);
});
test("no copy goes to a real address, not even with copies switched on for that person", async (t) => {
  const f = join(process.env.TMPDIR ?? "/tmp", `fe-out-${process.pid}.json`), left = []; writeFileSync(f, JSON.stringify({ host: "smtp.resend.com", port: 2465, user: "u", key: "k", from: "a@example.net", to: { "HCMDEMO.district": "real@example.net", district: "x" } }), { mode: 0o600 }); t.after(() => rmSync(f));
  writeFileSync(f, JSON.stringify({ host: "smtp.resend.com", port: 2465, user: "u", key: "k", from: "a@example.net", to: { "HCMDEMO.district": "real@example.net" } })); const copy = loadOutgoing({ on: true, file: f, log: () => {}, connect: () => ({ async sendMail(m) { left.push(m); } }) }); assert.ok(copy);
  const { createServer } = await import("node:net"), got = [], srv = createServer((c) => { let data = false; c.write("220 x Mailpit (Rehearsal inbox) ESMTP\r\n"); c.on("error", () => {}); c.on("data", (b) => { for (const l of b.toString().split("\r\n").slice(0, -1)) { if (data) { if (l === ".") { data = false; c.write("250 ok\r\n"); } else got.push(l); continue; } const w = l.slice(0, 4).toUpperCase(); if (w === "DATA") { data = true; c.write("354 go\r\n"); } else if (w === "QUIT") c.end("221 bye\r\n"); else c.write("250 ok\r\n"); } }); });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok)); t.after(() => srv.close()); const { put } = await start(t, { mailer: makeMailer({ port: srv.address().port, copy }) });
  assert.equal((await put()).result, "sent"); assert.ok(got.some((l) => /^From: "Campaign live \(demo\)" <reports@example\.org>/.test(l)), got.slice(0, 5).join("|")); assert.equal(left.length, 0);
});
test("it is in the activity list as the engine's, and a day has an end", async (t) => {
  const { s, put } = await start(t, { engineMost: 4 }); await put(); const all = (await s.call(null, "GET", "/audit?action=engine", undefined, { authorization: "Bearer national" })).body.entries; assert.equal(all.length, 1); assert.match(all[0].plain, /^The event engine sent a message by email to our test inbox/); assert.ok(!JSON.stringify(all).includes("Belozu has sent"), "not the words");
  for (let i = 1; i < 4; i++) assert.equal((await put({ id: `act_many_${i}` })).status, 201); assert.equal((await put({ id: "act_one_more" })).status, 429); assert.equal(s.sent.length, 4); s.time.at = new Date(+s.time.at + 86400001); assert.equal((await put({ id: "act_next_day" })).status, 201);
});
test("before each email the mail server has to say that it is a test inbox", async (t) => {
  let says = "220 mail.example.com ESMTP ready"; const { createServer } = await import("node:net"), seen = [], srv = createServer((c) => { c.on("error", () => {}); c.on("data", (b) => seen.push(b.toString())); if (says) c.write(`${says}\r\n`); });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok)); t.after(() => srv.close()); const { put } = await start(t, { mailer: makeMailer({ port: srv.address().port }) });
  assert.equal((await put()).status, 503); says = ""; assert.equal((await put()).status, 503); assert.deepEqual(seen, [], "not a word was said to it"); srv.close(); assert.equal((await put()).status, 503);
  for (const port of [25, 465, 587]) assert.throws(() => makeMailer({ port }), /real mail server/);
});
