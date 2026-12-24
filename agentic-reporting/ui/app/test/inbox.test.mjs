// What the server does for the Inbox, with a stand-in for the sharing service. An ill-meant email in a real browser: inbox-browser.mjs.   node --test test/inbox.test.mjs
import assert from "node:assert/strict"; import { readFileSync } from "node:fs"; import http from "node:http"; import { after, before, test } from "node:test";
const got = []; let away = false;
const MAIL = { id: "g_national1", unread: true, by: "District data officer, Belepim", report: { id: "r_one", title: "Performance", version: 2, link: "https://elsewhere.example/r/r_one?v=2" }, from: { name: "Campaign reports (demo)", address: "reports@example.org" }, subject: "Belepim reached 90%", at: "2026-12-24T04:00:05Z", text: "Belepim reached 90% <of> its target.", html: "<p>Belepim reached 90%</p>", files: [{ n: 0, name: "Performance.pdf", type: "application/pdf", size: 33000 }, { n: 1, name: "Performance.xlsx", type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", size: 21000 }] };
const { html, text, files, ...short } = MAIL, OWNER = "Bearer national";
const share = http.createServer((req, res) => {
  const u = req.url, mine = req.headers.authorization === OWNER, say = (s, v) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(v)); }; got.push([req.method, u, req.headers.authorization, Object.keys(req.headers).filter((k) => /demo|person|role/.test(k)).join()]);
  if (away) return say(503, {}); if (req.headers.authorization === "Bearer admin") return say(403, {}); if (!req.headers.authorization) return say(401, {});
  if (u === "/mail") return say(200, mine ? { unread: 1, emails: [{ ...short, files: 2 }] } : { unread: 0, emails: [] }); if (u === "/mail/unread") return say(200, { unread: mine ? 1 : 0 });
  if (!mine || !u.startsWith("/mail/g_national1")) return say(404, { error: { code: "NOT_FOUND" } });
  if (/\/files\/[01]$/.test(u)) { const f = files[+u.at(-1)]; res.writeHead(200, { "content-type": f.type, "content-disposition": `attachment; filename="${f.name}"` }); return res.end("a file"); }
  return u.endsWith("/read") ? say(200, {}) : say(200, { email: MAIL });
});
class Say extends Error { constructor(status, title, text) { super(text); this.status = status; this.title = title; } }
let app, under, inbox, unreadCount, atBase, frames, page, base;
before(async () => {
  await new Promise((ok) => share.listen(0, "127.0.0.1", ok)); process.env.SHARE = `http://127.0.0.1:${share.address().port}`;
  ({ inbox, unreadCount } = await import("../server/inbox.mjs")); ({ atBase } = await import("../server/base.mjs")); frames = await import("../src/frame/frame.mjs"); ({ frame: page } = await import("../src/read/html.mjs"));
  const json = (req, res, s, v) => { res.writeHead(s, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(v)); };
  const handle = async (req, res) => { const u = new URL(req.url, "http://x"), more = u.pathname.split("/").slice(3).filter(Boolean), auth = req.headers.authorization, go = (res, to) => { res.writeHead(303, { location: to }); res.end(); };
    if (more[0] === "unread") return unreadCount(req, res, auth ? { authorization: auth } : {}, json);
    try { await inbox(req, res, more, u, { who: auth ? { authorization: auth } : {} }, { go, Say }); } catch (e) { if (!(e instanceof Say)) throw e; res.writeHead(e.status); res.end(e.title); } };
  app = http.createServer(handle); under = http.createServer(atBase(handle, "/one")); await new Promise((ok) => under.listen(0, "127.0.0.1", ok));
  await new Promise((ok) => app.listen(0, "127.0.0.1", ok)); base = `http://127.0.0.1:${app.address().port}/r/inbox`;
});
after(() => { share.close(); app.close(); under.close(); });
const as = (who, path = "", more = {}) => fetch(base + path, { redirect: "manual", ...more, headers: { ...(who && { authorization: `Bearer ${who}` }), ...more.headers } });

test("the old addresses lead to the Inbox of the app, and to the same email there, also under a path", async () => {
  const to = async (from, at = base) => { const x = await fetch(at + from, { redirect: "manual", headers: { authorization: OWNER } }); return [x.status, x.headers.get("location")]; }, one = `http://127.0.0.1:${under.address().port}/one/r/inbox`;
  got.length = 0; assert.deepEqual(await to(""), [303, "/#/inbox"]); assert.deepEqual(await to("/g_national1"), [303, "/#/inbox/g_national1"]); assert.deepEqual(await to("", one), [303, "/one/#/inbox"]); assert.deepEqual(await to("/g_national1", one), [303, "/one/#/inbox/g_national1"]);
  assert.deepEqual(got, [], "a redirect opens nothing, so it marks nothing as read");
  assert.equal((await fetch(one + "/g_national1/0", { headers: { authorization: OWNER } })).status, 200, "files stay where they are");
});
test("who isn't signed in is sent to the sign-in first, not into the app", () => {
  // read.mjs needs its services to load, so the order is read from its text: the person is known before the inbox is asked.
  const text = readFileSync(new URL("../server/read.mjs", import.meta.url), "utf8"); assert.match(text, /r = await reader\(req, u\); if \(id === "inbox"\) return await inbox\(/); assert.equal(text.split("await inbox(").length, 2);
});
test("somebody else's file is the same as one that doesn't exist, and what is no email leads nowhere", async () => {
  for (const who of ["partner", "supervisor", "district"]) { const answers = []; for (const p of ["/g_national1/0", "/g_nothing1/0", "/%2e%2e%2fx", "/g_national1/0/1", "/g_national1/-1"]) { const r = await as(who, p); answers.push(`${r.status} ${await r.text()}`); } assert.equal(new Set(answers).size, 1, who); assert.match(answers[0], /^404 /); }
  assert.equal((await as("admin", "/g_national1/0")).status, 403); assert.equal((await as(null, "/g_national1/0")).status, 401);
});
test("only the sign-in says who is asking: nothing from the address", async () => {
  got.length = 0; await as("partner", "/g_national1/0?as=national&person=national", { headers: { "x-app": "x" } }); assert.deepEqual(got[0].slice(0, 3), ["GET", "/mail/g_national1/files/0", "Bearer partner"]);
});
test("files keep their kind; only a PDF opens in the browser, and nothing is kept", async () => {
  const down = await as("national", "/g_national1/0"), open = await as("national", "/g_national1/0?open"), sheet = await as("national", "/g_national1/1?open");
  assert.match(down.headers.get("content-disposition"), /^attachment; filename="Performance\.pdf"/); assert.match(open.headers.get("content-disposition"), /^inline/); assert.match(sheet.headers.get("content-disposition"), /^attachment/);
  for (const r of [down, open, sheet]) { assert.equal(r.headers.get("cache-control"), "no-store"); assert.equal(r.headers.get("x-content-type-options"), "nosniff"); }
});
test("sharing away: a file says so, and the header has no number instead of 0", async () => {
  assert.deepEqual(await (await as("national", "/unread")).json(), { unread: 1 }); assert.deepEqual(await (await as("admin", "/unread")).json(), { none: true }); away = true;
  try { const r = await as("national", "/g_national1/0"); assert.equal(r.status, 503); assert.match(await r.text(), /can't be opened right now/); assert.deepEqual(await (await as("national", "/unread")).json(), { unread: null }); } finally { away = false; }
});
test("the entry is on every reading page of somebody signed in, and in the app", async () => {
  assert.match(frames.headerHtml({ at: "reports", inbox: true }), /href="\/r\/inbox"/); assert.match(frames.headerHtml({ at: "inbox", inbox: true }), /data-inbox[^>]*aria-current="page"/); assert.doesNotMatch(frames.headerHtml({ at: "reports" }), /r\/inbox/);
  assert.match(readFileSync(new URL("../src/Shell.tsx", import.meta.url), "utf8"), /className="to-inbox" href="#\/inbox"/);
  const reading = (me) => page({ title: "T", body: "", css: "", js: "", nonce: "n", me, here: "/r/r_one" }), known = reading({ id: "national", label: "National", area: { code: "" } });
  assert.match(known, /data-inbox/); assert.match(known, /function countInbox[^]*querySelector\("\[data-inbox\]"\)/, "the page asks for the number itself"); assert.doesNotMatch(reading(null), /data-inbox/);
});
test("the Inbox shows an email only in that frame", () => { const t = readFileSync(new URL("../src/sending/index.tsx", import.meta.url), "utf8"); assert.match(t, /<iframe[^>]*sandbox=\{SANDBOX\}[^>]*srcDoc=\{mailPage\(m\.html\)\}/); assert.equal(t.split("m.html").length, 3); assert.doesNotMatch(t, /dangerouslySetInnerHTML/); });
