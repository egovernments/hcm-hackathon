// Everybody sees their own emails and nobody else's. The mail server here is a stand-in that, like the real one, shows everything to whoever asks it.
import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { join } from "node:path";
import { createVerifier } from "../../../platform/identity/lib/node/index.mjs";
import { makeMailer } from "../mail.mjs";
import { loadOutgoing } from "../outgoing.mjs";
import { setup } from "./helpers.mjs";
const { SignJWT, exportJWK, generateKeyPair } = createRequire(new URL("../../../platform/identity/lib/node/index.mjs", import.meta.url))("jose");
const good = await generateKeyPair("RS256"), T = "HCMDEMO", ISS = `http://sign-in.test/realms/${T}`;
const keys = createServer(async (_, res) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ keys: [{ ...(await exportJWK(good.publicKey)), kid: "k1", alg: "RS256", use: "sig" }] })); }); await new Promise((ok) => keys.listen(0, "127.0.0.1", ok)); keys.unref();
const verify = createVerifier({ issuers: [{ tenant: T, dataTenant: "ng.state", issuer: ISS, jwksUri: `http://127.0.0.1:${keys.address().port}/` }], audience: "share" });
const PEOPLE = { national: ["*"], state: ["Zemebodor"], district: ["Zemebodor/Belepim"], "district-2": ["Zemebodor/Kelodor"], supervisor: ["Zemebodor/Belepim/Triavizu"], partner: ["Zemebodor"], admin: [] };

/** A mail server's reading side. `box` is everything it holds; a search for an address is loose, as in the real one. */
async function mailServer(t) {
  const w = { box: [], down: false, asked: [] }, srv = createServer((req, res) => {
    const u = new URL(req.url, "http://x"), json = (x, s = 200) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(x)); }; w.asked.push(u.pathname); if (w.down) return json({}, 500);
    const q = u.searchParams.get("query") ?? "", to = /^to:"(.*)"$/.exec(q)?.[1], mid = /^message-id:"(.*)"$/.exec(q)?.[1];
    if (u.pathname === "/api/v1/search") return json({ messages: w.box.filter((m) => mid ? m.MessageID === mid : m.To[0].Address.includes(to.split("@")[0])).map((m) => ({ ...m, Created: m.Date, Attachments: m.files.length })) });
    const [, id, part] = /^\/api\/v1\/message\/([^/]+)(?:\/part\/([^/]+))?$/.exec(u.pathname) ?? [], m = w.box.find((x) => x.ID === id); if (!m) return json({}, 404);
    if (part) return res.end(m.files[Number(part) - 2].content);
    json({ ...m, Attachments: m.files.map((f, i) => ({ PartID: String(i + 2), FileName: f.filename, ContentType: f.contentType, Size: f.content.length })) });
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok)); t.after(() => srv.close());
  const reading = makeMailer({ inbox: `http://127.0.0.1:${srv.address().port}`, api: `http://127.0.0.1:${srv.address().port}` });
  w.put = (m, over = {}) => w.box.push({ ID: `mp${w.box.length}`, MessageID: m.messageId, From: { Name: "Campaign reports (demo)", Address: "reports@example.org" }, To: [{ Name: "", Address: m.to }], Subject: m.subject, Date: w.clock?.() ?? new Date().toISOString(), Text: m.text, HTML: m.html, files: (m.attachment ? m.attachment.files ?? [m.attachment] : []).map((f) => ({ filename: f.name, contentType: f.type, content: f.bytes })), ...over });
  w.mailer = { ...reading, async send(m) { w.put(m); } }; return w;
}
async function start(t) {
  const now = Object.entries(PEOPLE).map(([username, areas]) => ({ tenant: T, dataTenant: "ng.state", sub: `${username}-sub`, username, email: `${username}@example.org`, roles: [username.replace(/-\d$/, "")], areas, campaigns: ["*"] })), of = (u) => now.find((p) => p.username === u);
  const people = async () => structuredClone(now); people.one = async (_, sub) => structuredClone(now.find((p) => p.sub === sub) ?? null);
  const token = async (u) => { const p = of(u), at = Math.floor(Date.now() / 1000); return { token: await new SignJWT({ typ: "Bearer", preferred_username: u, email: p.email, realm_access: { roles: p.roles }, tenant: T, areas: p.areas, campaigns: p.campaigns }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer(ISS).setSubject(p.sub).setAudience(["share"]).setIssuedAt(at).setExpirationTime(at + 600).sign(good.privateKey) }; };
  const w = await mailServer(t), s = await setup({ signIn: "both", verify, people, mailer: w.mailer }); t.after(s.stop); w.clock = () => s.time.at.toISOString();
  const as = {}; for (const u of Object.keys(PEOPLE)) as[u] = await token(u);
  const send = async (from, to, o = {}) => { const r = (await s.call(from, "POST", "/reports", { spec: s.spec({ title: o.title ?? "Daily", audience: o.audience }) })).body.report, x = await s.call(from, "POST", "/shares", { reportId: r.id, channel: "email", to, formats: ["pdf"], ...(o.range && { range: o.range }) }); assert.equal(x.status, 201, JSON.stringify(x.body)); s.time.at = new Date(+s.time.at + 60000); return r; };
  const list = async (who) => (await s.call(who, "GET", "/mail")).body;
  return { s, w, as, of, send, list, token };
}
test("each person sees their own emails, newest first; nobody sees anybody else's", async (t) => {
  const { s, w, as, send, list } = await start(t); await send(as.state, ["role:district", "role:supervisor"], { title: "First" }); await send(as.state, ["me", "role:district"], { title: "Second" }); await send(as.state, ["role:partner"], { title: "For partners", audience: "partner" });
  const got = {}; for (const u of Object.keys(PEOPLE)) if (u !== "admin") got[u] = (await list(as[u])).emails;
  assert.deepEqual(Object.fromEntries(Object.entries(got).map(([u, l]) => [u, l.length])), { national: 0, state: 1, district: 2, "district-2": 2, supervisor: 1, partner: 1 }); assert.ok(got.district[0].at > got.district[1].at); assert.match(got.district[0].report.title, /Second/);
  assert.equal(new Set(Object.values(got).flat().map((e) => e.id)).size, 7, "no email is in two inboxes");
  for (const [u, mails] of Object.entries(got)) for (const e of mails) for (const other of Object.keys(got)) {
    const a = await s.call(as[other], "GET", `/mail/${e.id}`), f = await s.call(as[other], "GET", `/mail/${e.id}/files/1`), m = await s.call(as[other], "POST", `/mail/${e.id}/read`, { read: true });
    if (other === u) { assert.equal(a.status, 200); assert.equal(a.body.email.text, w.box.find((x) => x.MessageID.startsWith(e.id)).Text, "the text as it was sent"); } else { assert.deepEqual([a.status, f.status, m.status], [404, 404, 404], `${other} asks for ${u}'s`); assert.deepEqual(a.body, (await s.call(as[other], "GET", "/mail/g_nothing0")).body, "the same words as for an id that doesn't exist"); }
  }
  const mine = await s.call(as.state, "GET", `/mail/${got.state[0].id}/files/1`); assert.equal(mine.status, 200); assert.equal(mine.headers.get("content-type"), "application/pdf"); assert.ok(s.app.db.get("SELECT 1 FROM audit WHERE action = 'mail.file' AND item_id = ?", got.state[0].report.id), "who opened a file is written down"); assert.match(mine.headers.get("content-disposition"), /^attachment/); assert.equal(mine.headers.get("cache-control"), "no-store");
  assert.equal((await s.call(null, "GET", "/mail")).status, 401); assert.equal((await s.call(as.admin, "GET", "/mail")).status, 403); assert.equal((await s.call(as.national, "GET", `/mail?to=state@example.org&person=${T}:state-sub`)).body.emails.length, 0, "nothing in the address changes who is asking");
  assert.equal((await s.call(as.national, "GET", "/mail", undefined, { "x-demo-role": "state", "x-demo-person": "state" })).body.emails?.length ?? 0, 0);
});
test("an email counts only when this service sent it to this account and it went to the account's address", async (t) => {
  const { s, w, as, of, send, list, token } = await start(t); await send(["state"], ["role:district"], { title: "From the menu" }); assert.ok(w.box.some((m) => m.To[0].Address === "district@example.org")); assert.equal((await list(as.district)).emails.length, 0, "the made-up person of the menu has the same address, not the same inbox");
  await send(as.state, ["role:district"]); const [e] = (await list(as.district)).emails, i = w.box.findIndex((m) => m.MessageID.startsWith(e.id)), was = structuredClone(w.box[i].To);
  w.put({ to: "district@example.org", messageId: "x1@elsewhere.example.org", subject: "Not ours", text: "x", html: "x" }); assert.equal((await list(as.district)).emails.length, 1);
  w.box[i].To = [{ Address: "district-2@example.org" }]; assert.equal((await list(as.district)).emails.length, 0); assert.equal((await s.call(as.district, "GET", `/mail/${e.id}`)).status, 404); assert.equal((await s.call(as.district, "GET", `/mail/${e.id}/files/1`)).status, 404);
  w.box[i].To = [...was, { Address: "state@example.org" }]; assert.equal((await s.call(as.district, "GET", `/mail/${e.id}`)).status, 404); w.box[i].To = was;
  of("district-2").email = "district@example.org"; const taken = await token("district-2"); assert.equal((await s.call(taken, "GET", `/mail/${e.id}`)).status, 404, "an account that takes over an address doesn't get the old emails"); assert.equal((await list(taken)).emails.length, 0);
});
test("read and unread, the number for the header, and an email whose report is no longer shared", async (t) => {
  const { s, as, send, list } = await start(t); const r = await send(as.state, ["role:district"]); await send(as.state, ["role:district"]); const [, old] = (await list(as.district)).emails; const n = async () => (await s.call(as.district, "GET", "/mail/unread")).body.unread;
  assert.equal(await n(), 2); await s.call(as.district, "GET", `/mail/${old.id}`); assert.equal(await n(), 2, "looking something up changes nothing"); await s.call(as.district, "POST", `/mail/${old.id}/read`, { read: true }); await s.call(as.district, "POST", `/mail/${old.id}/read`, { read: true }); assert.equal(await n(), 1); assert.equal((await s.call(as["district-2"], "GET", "/mail/unread")).body.unread, 2);
  await s.call(as.district, "POST", `/mail/${old.id}/read`, { read: false }); assert.equal(await n(), 2); assert.equal((await s.call(as.district, "POST", `/mail/${old.id}/read`, { read: "yes" })).status, 422);
  assert.match(old.report.link, new RegExp(`/r/${r.id}`)); assert.equal((await s.call(as.state, "DELETE", `/reports/${r.id}`)).status, 200); const after = (await s.call(as.district, "GET", `/mail/${old.id}`)).body.email; assert.equal(after.report.link, null); assert.ok(after.text.length > 10);
});
test("an email about chosen days: the link in the inbox names them too, not for a partner", async (t) => {
  const { as, send, list } = await start(t), range = { from: "2026-08-29", to: "2026-08-31" }; await send(as.state, ["role:district"], { range }); await send(as.state, ["role:partner"], { audience: "partner", range });
  assert.match((await list(as.district)).emails[0].report.link, /[?&]from=2026-08-29&to=2026-08-31$/); assert.doesNotMatch((await list(as.partner)).emails[0].report.link, /from=|to=/);
});
test("the mail server away: said plainly, nothing lost", async (t) => {
  const { s, w, as, send, list } = await start(t); await send(as.state, ["role:district"]); const [e] = (await list(as.district)).emails; w.down = true;
  for (const p of ["/mail", "/mail/unread", `/mail/${e.id}`, `/mail/${e.id}/files/1`]) { const x = await s.call(as.district, "GET", p); assert.deepEqual([x.status, x.body.error.code], [503, "INBOX_AWAY"], p); assert.doesNotMatch(JSON.stringify(x.body), /127\.0\.0\.1|answered/); } w.down = false; assert.equal((await list(as.district)).emails.length, 1);
});
test("copies to real addresses: off by default, and then only for the people on the list", async (t) => {
  const { s } = await start(t), file = join(s.dir, "outgoing.json"), out = [], logs = [], log = (x) => logs.push(x), connect = (o) => ({ o, sendMail: async (m) => { if (out.fail) throw Object.assign(new Error("someone@real.example.org refused, key abc-key"), { code: "EAUTH" }); out.push(m); } });
  const set = { host: "smtp.resend.com", port: 2465, user: "resend", key: "abc-key", from: "reports@example.org", to: { "HCMDEMO.district": "someone@real.example.org" }, most: 2 }, load = (c, mode = 0o600, on = true) => { writeFileSync(file, JSON.stringify(c)); chmodSync(file, mode); return loadOutgoing({ on, file, log, connect }); };
  assert.equal(load(set, 0o600, false), null); assert.equal(load(set, 0o644), null); for (const bad of [{ host: "127.0.0.1" }, { port: 587 }, { port: 25 }, { key: "" }, { to: {} }, { to: { "HCMDEMO.district": "a@b.example.org, c@d.example.org" } }]) assert.equal(load({ ...set, ...bad }), null, JSON.stringify(bad)); assert.equal(loadOutgoing({ on: true, file: join(s.dir, "none"), log, connect }), null);
  const copy = load(set), m = { subject: "S", text: "Hello. This email stays in a test inbox.", html: "<p>This email stays in a test inbox.</p>", messageId: "g_1@hack-share.example.org", attachments: [] };
  assert.deepEqual([await copy({ ...m, account: "HCMDEMO.state" }), await copy({ ...m, account: null }), out.length], ["not on the list", "not on the list", 0]); assert.equal(await copy({ ...m, account: "HCMDEMO.district" }), "copied"); assert.equal(out[0].to.address, "someone@real.example.org"); assert.equal(out[0].headers["Resend-Idempotency-Key"], m.messageId); assert.doesNotMatch(out[0].text + out[0].html, /stays in a test inbox/);
  out.fail = true; assert.equal(await copy({ ...m, account: "HCMDEMO.district" }), "failed"); out.fail = false; assert.equal(await copy({ ...m, account: "HCMDEMO.district" }), "enough for today"); assert.doesNotMatch(logs.join(" "), /real\.example|abc-key/);
});
