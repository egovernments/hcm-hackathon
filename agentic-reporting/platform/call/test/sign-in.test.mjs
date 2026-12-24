// A real sign-in instead of the choice of person, the public name, and who may open a call. The engine here is a small stand-in that takes only tokens meant for it.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import { fakeKeycloak } from "./fake-keycloak.mjs";
import { makePeople } from "../lib/people.mjs";
import { call, port, until } from "./world.mjs";

const PLACE = "Zemebodor/Belepim/Belozu", NAME = "call.example.test"; let kc, engine, desk, dir; const got = [];
before(async () => {
  dir = mkdtempSync(join(tmpdir(), "call-kc-")); const file = join(dir, "call.json"); kc = await fakeKeycloak(await port(), file);
  const { createVerifier } = await import("../../identity/lib/node/index.mjs"), verify = createVerifier({ issuers: [{ tenant: "HCMDEMO", issuer: kc.issuer }], audience: "engine" }), p = await port(); engine = { url: `http://127.0.0.1:${p}`, off: false, old: false };
  const server = createServer(async (req, res) => {
    const parts = []; for await (const b of req) parts.push(b); const json = (s, o) => res.writeHead(s, { "content-type": "application/json" }).end(JSON.stringify(o)); if (req.url === "/health") return json(200, { engine: "hack-engine", ok: true, mode: "log_only" }); if (engine.off) return res.destroy();
    if (engine.old) return json(401, { error: { code: "sign_in", text: "Sign in." } }); let who; try { who = await verify(/^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1]); } catch { return json(401, { error: { code: "sign_in", text: "Sign in." } }); } assert.equal(req.headers.cookie, undefined);
    if (req.url === "/api/me") return json(200, { person: { id: who.id, role: "supervisor", role_label: "Field supervisor", place: PLACE }, may: { see: true, capture: true }, places: [PLACE] });
    if (req.url === "/api/status") return json(200, { answers: engine.answers ?? "prepared" });
    if (req.url === "/api/capture") { const b = JSON.parse(Buffer.concat(parts)); got.push({ ...b, who: who.id }); return json(202, { event: { id: "e", chain: "c" }, new: true }); } json(404, {});
  }); await new Promise((r) => server.listen(p, "127.0.0.1", r)); engine.close = () => { server.closeAllConnections(); server.close(); };
  const q = await port(), base = `http://127.0.0.1:${q}`; desk = await call(engine, { CALL_PORT: String(q), CALL_SIGN_IN: "token", CALL_BASE_URL: base, IDENTITY_CLIENT: file, CALL_PUBLIC_HOSTS: NAME, CALL_MARK: "field" }, undefined, base);
});
after(async () => { await desk?.close(); kc?.close(); engine?.close(); rmSync(dir, { recursive: true, force: true }); });

const jar = () => { const c = new Map(); return { get text() { return [...c].map(([k, v]) => `${k}=${v}`).join("; "); }, take(r) { for (const x of r.headers.getSetCookie()) { const [k, v] = x.split(";")[0].split(/=(.*)/s); if (v && !/Max-Age=0/.test(x)) c.set(k, v); else c.delete(k); } } }; };
async function signIn(user = "supervisor-belozu") { kc.user = user; const j = jar(), a = await fetch(`${desk.base}/auth/login?next=/`, { redirect: "manual" }); j.take(a); const b = await fetch(a.headers.get("location"), { redirect: "manual" }), d = await fetch(b.headers.get("location"), { redirect: "manual", headers: { cookie: j.text } }); assert.equal(d.status, 302); j.take(d); return j; }
const ask = async (j, path, body, headers = {}) => { const r = await fetch(desk.base + path, { method: body ? "POST" : "GET", headers: { cookie: j?.text ?? "", ...(body && { origin: desk.base, "content-type": "application/json" }), ...headers }, body: body && JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => null) }; };
/** Like the proxy: another Host. */
const via = (path, headers, method = "GET", body) => new Promise((ok, no) => { const u = new URL(desk.base), r = request({ host: u.hostname, port: u.port, path, method, headers: { "content-type": "application/json", ...headers } }, (a) => { let t = ""; a.on("data", (d) => t += d).on("end", () => ok({ status: a.statusCode, t })); }); r.on("error", no); r.end(body); });

test("nobody without a sign-in; made-up people can't be chosen, and a made-up cookie or token opens nothing", async () => {
  const d = await ask(null, "/api/desk"); assert.equal(d.json.sign_in, "token"); assert.equal((await ask(null, "/health")).json.simulated, false); assert.equal(d.json.me, null); for (const p of ["/api/people"]) assert.equal((await ask(null, p)).status, 404); assert.equal((await ask(null, "/api/sign-in", { person: "national" })).status, 404);
  for (const headers of [{}, { cookie: "engine_person=anything" }, { authorization: "Bearer abc" }]) assert.equal((await ask(null, "/api/calls", { place: PLACE, typing: true }, headers)).status, 401);
});
test("signed in: one report, as that person, also when the token ran out during the call and the engine was away; no token on the page or in the log", async () => {
  kc.seconds = 31; const j = await signIn(), me = (await ask(j, "/api/desk")).json.me; assert.equal(me.person.id, "HCMDEMO.supervisor-belozu"); const c = (await ask(j, "/api/calls", { place: PLACE, typing: true })).json, path = `/api/calls/${c.call}`; assert.ok(c.call);
  // Words sent before the desk answers are refused, never silently dropped; so trying again until it takes them is enough.
  await until(async () => (await ask(j, path, { do: "say", text: "No medicine in Belozu" })).status === 200); await new Promise((r) => setTimeout(r, 2000)); engine.off = true; const before = kc.renewed; await ask(j, path, { do: "yes" }); await new Promise((r) => setTimeout(r, 800)); assert.equal(got.length, 0); engine.off = false; await ask(j, path, { do: "hang_up" });
  await until(() => got.length).catch((e) => { throw new Error(`${e.message}: ${desk.server.out.slice(-1500)}`); }); assert.ok(kc.renewed > before, "the sign-in was renewed"); await new Promise((r) => setTimeout(r, 800)); assert.deepEqual(got.map((g) => [g.who, g.text, g.confirmed]), [["HCMDEMO.supervisor-belozu", "No medicine in Belozu", true]]);
  for (const x of [JSON.stringify((await ask(j, "/api/desk")).json), JSON.stringify(c), desk.server.out, ...readdirSync(desk.state).map((f) => readFileSync(join(desk.state, f), "utf8"))]) for (const t of kc.tokens) assert.ok(!x.includes(t)); kc.seconds = 300;
});
/** One report, hung up while the engine refuses every token. */
async function refused(text) { const j = await signIn(), c = (await ask(j, "/api/calls", { place: PLACE, typing: true })).json, path = `/api/calls/${c.call}`; await until(async () => (await ask(j, path, { do: "say", text })).status === 200); engine.old = true; await ask(j, path, { do: "hang_up" }); await new Promise((r) => setTimeout(r, 1000)); assert.ok(!got.some((g) => g.text === text)); return j; }
test("the engine takes no token for a while, as when Keycloak gets another address: the report arrives by itself, once", async () => {
  await refused("First: no medicine"); engine.old = false; await until(() => got.some((g) => g.text === "First: no medicine")); await new Promise((r) => setTimeout(r, 800)); assert.equal(got.filter((g) => g.text === "First: no medicine").length, 1);
});
test("the sign-in ended meanwhile: after signing in again the words are offered, and go out once with the same key", async () => {
  const j = await refused("Second: no medicine"); await fetch(`${desk.base}/auth/logout`, { redirect: "manual", headers: { cookie: j.text } }); await new Promise((r) => setTimeout(r, 1000)); engine.old = false; const k = await signIn(); assert.equal((await ask(k, "/api/desk")).json.waiting, 1);
  const r = await ask(k, "/api/waiting", {}); assert.equal(r.json.sent, 1, JSON.stringify(r)); assert.equal((await ask(k, "/api/desk")).json.waiting, 0); assert.equal(got.filter((g) => g.text === "Second: no medicine").length, 1);
});
test("a call belongs to the browser that began it, even if somebody else learns its address", async () => {
  const a = await signIn(), b = await signIn("somebody-else"), c = (await ask(a, "/api/calls", { place: PLACE, typing: true })).json, path = `/api/calls/${c.call}`; for (const j of [b, null]) { assert.equal((await ask(j, `${path}/stream`)).status, 404); assert.equal((await ask(j, path, { do: "hang_up" })).status, 404); } assert.equal((await ask(a, path, { do: "hang_up" })).status, 200);
});
test("the public name: only https pages of that very name; any other name is refused", async () => {
  const j = await signIn(), body = JSON.stringify({ place: PLACE, typing: true }), go = (host, origin) => via("/api/calls", { host, cookie: j.text, ...(origin && { origin }) }, "POST", body).then((r) => r.status);
  assert.equal(await go(NAME, `https://${NAME}`), 201); for (const o of [`http://${NAME}`, "https://evil.example", "https://evil.call.example.test", "null", undefined]) assert.equal(await go(NAME, o), 403, String(o)); assert.equal(await go("evil.example", "https://evil.example"), 421); assert.equal((await via("/api/desk", { host: "evil.example" })).status, 421); assert.equal((await via("/", { host: NAME })).status, 200);
  const line = (origin) => new Promise((r) => { const w = new WebSocket(`${desk.base.replace("http", "ws")}/api/calls/${"0".repeat(32)}/sound`, { headers: { host: NAME, origin } }); w.on("close", (c) => r(c)); w.on("unexpected-response", (_q, a) => { r(a.statusCode); w.terminate(); }); w.on("error", () => {}); }); assert.equal(await line(`http://${NAME}`), 403); assert.equal(await line("https://evil.example"), 403); assert.equal(await line(`https://${NAME}`), 401);
});
test("a public name without Keycloak, or another organisation: the server doesn't start", async () => {
  await assert.rejects(makePeople({ mode: "demo", open: [NAME] }), /CALL_SIGN_IN=token/); await assert.rejects(makePeople({ open: [NAME] }), /CALL_SIGN_IN=token/);
  const file = join(dir, "other.json"), old = process.env.IDENTITY_CLIENT; writeFileSync(file, JSON.stringify({ client: "call", issuers: [{ tenant: "OTHER", label: "x", issuer: kc.issuer, clientSecret: "made-up" }] }), { mode: 0o600 }); process.env.IDENTITY_CLIENT = file; try { await assert.rejects(makePeople({ mode: "token", baseUrl: desk.base }), /HCMDEMO/); } finally { if (old === undefined) delete process.env.IDENTITY_CLIENT; else process.env.IDENTITY_CLIENT = old; }
});
test("signed out in another tool: within seconds the call takes and shows nothing more, and the next person gets nothing of it", async () => {
  kc.out.clear(); const j = await signIn(); assert.equal((await ask(j, "/auth/me")).json.person.username, "supervisor-belozu"); assert.equal((await ask(null, "/auth/me")).status, 401); const c = (await ask(j, "/api/calls", { place: PLACE, typing: true })).json, path = `/api/calls/${c.call}`, had = got.length; await until(async () => (await ask(j, path, { do: "say", text: "Third: no medicine" })).status === 200);
  const open = await fetch(`${desk.base}${path}/stream`, { headers: { cookie: j.text } }); let seen = "", closed = false; void (async () => { for await (const b of open.body) seen += Buffer.from(b); closed = true; })().catch(() => { closed = true; }); await until(() => seen.includes("Third")); assert.ok((await ask(j, "/api/still")).json.session);
  kc.out.add("supervisor-belozu"); await until(() => closed, 6000, "the open line stayed open"); assert.match(seen, /signed_out"\}\n\n$/); await new Promise((r) => setTimeout(r, 500));
  assert.equal((await ask(j, path, { do: "yes" })).status, 401); assert.equal((await ask(j, `${path}/stream`)).status, 401); assert.equal((await ask(j, "/api/calls", { place: PLACE, typing: true })).status, 401); assert.equal((await ask(j, "/api/still")).json.session, null); assert.equal((await ask(j, "/auth/me")).status, 401); assert.equal(got.length, had);
  const next = await signIn("district"); assert.equal((await ask(next, "/api/desk")).json.waiting, 0); assert.equal((await ask(next, "/api/waiting", {})).json.sent, 0); assert.equal((await ask(next, path, { do: "yes" })).status, 404); assert.equal(got.length, had);
  kc.out.clear(); const back = await signIn(); assert.equal((await ask(back, "/api/desk")).json.waiting, 1); assert.equal((await ask(back, "/api/waiting", {})).json.sent, 1); assert.deepEqual(got.slice(had).map((g) => [g.who, g.text, g.confirmed]), [["HCMDEMO.supervisor-belozu", "Third: no medicine", false]]);
});
test("Keycloak silent: 'try again shortly', the report is kept and goes out by itself afterwards, once", async () => {
  const j = await signIn(), c = (await ask(j, "/api/calls", { place: PLACE, typing: true })).json, path = `/api/calls/${c.call}`, had = got.length; await until(async () => (await ask(j, path, { do: "say", text: "Fourth: no medicine" })).status === 200); kc.slow = 8000; await new Promise((r) => setTimeout(r, 3500)); // the last answer counts for 3 seconds
  const r = await ask(j, path, { do: "yes" }); assert.equal(r.status, 503); assert.match(r.json.error.text, /Try again shortly/); assert.equal((await ask(j, "/api/desk")).status, 503); assert.equal((await ask(j, path, { do: "hang_up" })).status, 200); await new Promise((r) => setTimeout(r, 1000)); assert.equal(got.length, had);
  kc.slow = 0; await until(() => got.length > had); await new Promise((r) => setTimeout(r, 1000)); assert.deepEqual(got.slice(had).map((g) => g.text), ["Fourth: no medicine"]);
});
test("with a real sign-in the engine is asked as that person whether a model reads; without one the page says nothing", async () => {
  const j = await signIn(); engine.answers = "model"; try {
    assert.equal((await ask(j, "/api/desk")).json.reads, "model"); assert.equal((await ask(null, "/api/desk")).json.reads, null);
    assert.equal((await ask(j, "/api/calls", { place: PLACE, typing: true })).json.error.code, "told"); const r = await ask(j, "/api/calls", { place: PLACE, typing: true, told: true }); assert.equal(r.status, 201); await ask(j, `/api/calls/${r.json.call}`, { do: "hang_up" });
  } finally { engine.answers = undefined; } assert.equal((await ask(j, "/api/desk")).json.reads, null);
});
test("signing out, and a sign-in Keycloak has ended", async () => {
  const j = await signIn(); const out = await fetch(`${desk.base}/auth/logout`, { redirect: "manual", headers: { cookie: j.text } }); assert.ok(out.headers.get("location").startsWith(`${kc.issuer}/logout`)); assert.equal((await ask(j, "/api/desk")).json.me, null);
  kc.seconds = 5; const k = await signIn(); kc.ended = true; assert.equal((await ask(k, "/api/calls", { place: PLACE, typing: true })).status, 401); kc.ended = false; kc.seconds = 300;
});
