// The inbox page with a stand-in for the sharing service. An ill-meant email in a real browser: inbox-browser.mjs.   node --test test/inbox.test.mjs
import assert from "node:assert/strict"; import http from "node:http"; import { after, before, test } from "node:test";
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
let app, inbox, unreadCount, frames, page, base;
before(async () => {
  await new Promise((ok) => share.listen(0, "127.0.0.1", ok)); process.env.SHARE = `http://127.0.0.1:${share.address().port}`;
  ({ inbox, unreadCount } = await import("../server/inbox.mjs")); frames = await import("../src/frame/frame.mjs"); ({ frame: page } = await import("../src/read/html.mjs"));
  const json = (req, res, s, v) => { res.writeHead(s, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(v)); };
  app = http.createServer(async (req, res) => { const u = new URL(req.url, "http://x"), more = u.pathname.split("/").slice(3).filter(Boolean), auth = req.headers.authorization;
    if (more[0] === "unread") return unreadCount(req, res, auth ? { authorization: auth } : {}, json);
    try { await inbox(req, res, more, u, { who: auth ? { authorization: auth } : {} }, { json, Say, go: (res, to) => { res.writeHead(303, { location: to }); res.end(); }, page: (req, res, s, u, r, { title, body }) => { res.writeHead(s, { "content-type": "text/html", "cache-control": "no-store" }); res.end(`<title>${title}</title>${body}`); } }); }
    catch (e) { if (!(e instanceof Say)) throw e; res.writeHead(e.status); res.end(e.title); } });
  await new Promise((ok) => app.listen(0, "127.0.0.1", ok)); base = `http://127.0.0.1:${app.address().port}/r/inbox`;
});
after(() => { share.close(); app.close(); });
const as = (who, path = "", more = {}) => fetch(base + path, { redirect: "manual", ...more, headers: { ...(who && { authorization: `Bearer ${who}` }), ...more.headers } });

test("the list and one email, for the person they were sent to", async () => {
  const l = await (await as("national")).text(); assert.match(l, /<h1>Inbox<\/h1>/); assert.match(l, /1 unread/); assert.match(l, /test inbox\. Nobody outside/); assert.match(l, /href="\/r\/inbox\/g_national1"/); assert.match(l, /2 files/);
  const m = await (await as("national", "/g_national1")).text(); assert.match(m, /class="rd-button ib-go" href="\/r\/r_one\?v=2"/, "the report on this site, whatever host the email names"); assert.match(m, /90% &#60;of&#62; its/); assert.match(m, /Performance\.xlsx/);
  assert.ok(got.some(([method, u]) => method === "POST" && u === "/mail/g_national1/read"), "opened is read");
});
test("somebody else's email is the same as one that doesn't exist, also its files", async () => {
  for (const who of ["partner", "supervisor", "district"]) { const answers = []; for (const p of ["/g_national1", "/g_nothing1", "/g_national1/0", "/g_nothing1/0", "/../../x", "/g_national1/0/1", "/g_national1/-1"]) { const r = await as(who, p.startsWith("/..") ? "/%2e%2e%2fx" : p); answers.push(`${r.status} ${await r.text()}`); } assert.equal(new Set(answers).size, 1, who); assert.match(answers[0], /^404 /); }
  assert.match(await (await as("partner")).text(), /No emails yet/); assert.equal((await as("admin")).status, 403); assert.equal((await as(null)).status, 401);
});
test("only the sign-in says who is asking: nothing from the address, and marking only from this site", async () => {
  got.length = 0; await as("partner", "?as=national&person=national", { headers: { "x-app": "x" } }); assert.deepEqual(got[0].slice(0, 3), ["GET", "/mail", "Bearer partner"]);
  assert.equal((await as("national", "/g_national1?unread", { method: "POST", headers: { "sec-fetch-site": "cross-site" } })).status, 403); assert.equal((await as("national", "/g_national1", { method: "POST" })).status, 403);
  assert.equal((await as("national", "/g_national1?unread", { method: "POST" })).status, 303);
});
test("files keep their kind; only a PDF opens in the browser, and nothing is kept", async () => {
  const down = await as("national", "/g_national1/0"), open = await as("national", "/g_national1/0?open"), sheet = await as("national", "/g_national1/1?open");
  assert.match(down.headers.get("content-disposition"), /^attachment; filename="Performance\.pdf"/); assert.match(open.headers.get("content-disposition"), /^inline/); assert.match(sheet.headers.get("content-disposition"), /^attachment/);
  for (const r of [down, open, sheet]) { assert.equal(r.headers.get("cache-control"), "no-store"); assert.equal(r.headers.get("x-content-type-options"), "nosniff"); }
});
test("sharing away: the page says so, and the header has no number instead of 0", async () => {
  assert.deepEqual(await (await as("national", "/unread")).json(), { unread: 1 }); assert.deepEqual(await (await as("admin", "/unread")).json(), { none: true }); away = true;
  try { const r = await as("national"); assert.equal(r.status, 503); assert.match(await r.text(), /can't be opened right now/); assert.deepEqual(await (await as("national", "/unread")).json(), { unread: null }); } finally { away = false; }
});
test("the entry is on every reading page of somebody signed in, and in the app", async () => {
  const reading = (me) => page({ title: "T", body: "", css: "", js: "", nonce: "n", me, here: "/r/r_one" }), known = reading({ id: "national", label: "National", area: { code: "" } });
  assert.match(known, /data-inbox/); assert.match(known, /function countInbox[^]*querySelector\("\[data-inbox\]"\)/, "the page asks for the number itself"); assert.doesNotMatch(reading(null), /data-inbox/);
  assert.match(frames.headerHtml({ at: "reports", inbox: true }), /href="\/r\/inbox"/); assert.match(frames.headerHtml({ at: "inbox", inbox: true }), /data-inbox[^>]*aria-current="page"/); assert.doesNotMatch(frames.headerHtml({ at: "reports" }), /r\/inbox/);
  const { readFileSync } = await import("node:fs"); assert.match(readFileSync(new URL("../src/Shell.tsx", import.meta.url), "utf8"), /href="\/r\/inbox"/);
});
