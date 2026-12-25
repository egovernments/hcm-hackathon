// For the tests: an engine of our own, a door in front of it that can answer 503, and the call server, each as its own process on a free port from 18700 to 18749, without 18745, where the trial desk runs.
import { spawn } from "node:child_process";
import { createServer, request } from "node:http";
import { createServer as net } from "node:net";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ringer, warehouse } from "./fake-ring.mjs";

const HERE = import.meta.dirname, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), given = new Set();
/** Test files run side by side: a port belongs to the first process that writes its number down, until that process is gone. */
function mine(p) { const f = join(tmpdir(), `call-port-${p}`); for (let i = 0; i < 2; i++) { try { writeFileSync(f, String(process.pid), { flag: "wx" }); return true; } catch { try { process.kill(Number(readFileSync(f, "utf8")), 0); return false; } catch { rmSync(f, { force: true }); } } } return false; }
export async function port() { const from = Math.floor(Math.random() * 50); for (let i = 0; i < 50; i++) { const p = 18700 + (from + i) % 50; if (p === 18745 || given.has(p) || !mine(p)) continue; if (await new Promise((r) => { const s = net().once("error", () => r(false)).listen(p, "127.0.0.1", () => s.close(() => r(true))); })) { given.add(p); return p; } } throw new Error("No free port."); }
export async function until(what, ms = 15000, why = "it didn't happen in time") { const end = Date.now() + ms; for (;;) { const v = await what(); if (v) return v; if (Date.now() > end) throw new Error(why); await sleep(25); } }
function run(file, env) {
  const child = spawn(process.execPath, [file], { env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env }, stdio: ["ignore", "pipe", "pipe"] }), p = { child, out: "" }; for (const s of [child.stdout, child.stderr]) s.on("data", (b) => { p.out += b; });
  p.stop = (sig = "SIGKILL") => new Promise((r) => { if (child.exitCode !== null || child.signalCode) return r(); child.once("exit", r); child.kill(sig); }); return p;
}
/** keycloak: the client file for the second entrance, which takes only a Keycloak sign-in. Its address is `door.signedIn`. */
export async function engine({ mode, keycloak } = {}) {
  const p = await port(), k = keycloak && await port(), state = mkdtempSync(join(tmpdir(), "call-engine-")), base = `http://127.0.0.1:${p}`;
  const go = () => run(join(HERE, "../../engine/index.mjs"), { ENGINE_HOST: "127.0.0.1", ENGINE_PORT: String(p), ENGINE_STATE: state, ENGINE_THINK: "stand-in", ENGINE_SPEED: "0", ...(k && { IDENTITY_CLIENT: keycloak, ENGINE_SIGNIN_PORT: String(k), ENGINE_SIGNIN_URL: `http://127.0.0.1:${k}` }) }); let e = go(); const there =() => until(async () => { if (e.child.exitCode !== null) throw new Error(e.out); try { return (await (await fetch(`${base}/health`)).json()).engine === "hack-engine" && e.out.includes(base); } catch { return false; } }, 90_000, "the engine didn't start"); await there();
  // answers: what the engine says about who answers, such as "model"; "silent" = it doesn't tell.
  // The door: refuse = 503 for capture, lose = the engine takes it but the answer gets lost.
  const door = { refuse: false, lose: false, seen: [], answers: undefined }, q = await port(), front = createServer(async (req, res) => {
    const parts = []; for await (const b of req) parts.push(b); const body = Buffer.concat(parts), capture = req.url === "/api/capture";
    if (req.url.startsWith("/api/warehouse")) return door.warehouse.answer(req, res, body.length ? JSON.parse(body) : null).catch(() => res.destroy());
    if (req.url.startsWith("/api/calls") && !door.old) return door.ring.answer(req, res, body.length ? JSON.parse(body) : null).catch(() => res.destroy()); // the engine is off
    if (capture && door.outside && JSON.parse(body).text.includes(door.outside)) { res.writeHead(422, { "content-type": "application/json" }); return res.end(JSON.stringify({ error: { code: "outside_area", text: "Pluarambo isn't in your area. Please call about your own area." } })); }
    if (capture) door.seen.push(JSON.parse(body)); if (capture && door.refuse) { res.writeHead(503, { "content-type": "application/json" }); return res.end(JSON.stringify({ error: { code: "no_room", text: "This can't be stored right now. Nothing was received; please send it again later." } })); }
    const f = `http://127.0.0.1:${q}`, r = request(base + req.url, { method: req.method, headers: { ...req.headers, host: `127.0.0.1:${p}`, ...(req.headers.origin === f && { origin: base }) } }, (a) => {
      if (door.answers && req.url === "/api/status") { const got = []; a.on("data", (b) => got.push(b)); return a.on("end", () => { if (door.answers === "silent") { res.writeHead(503, { "content-type": "application/json" }); return res.end("{}"); } const { "content-length": _, ...head } = a.headers; res.writeHead(a.statusCode, head); res.end(JSON.stringify({ ...JSON.parse(Buffer.concat(got)), answers: door.answers })); }); }
      if (capture && door.lose) { a.resume(); return a.on("end", () => res.destroy()); } res.writeHead(a.statusCode, a.headers); a.pipe(res); }); r.on("error", () => res.destroy()); r.end(body);
  }); await new Promise((r) => front.listen(q, "127.0.0.1", r)); door.url = `http://127.0.0.1:${q}`; door.direct = base; door.ring = ringer(base); door.warehouse = warehouse(base); if (k) door.signedIn = `http://127.0.0.1:${k}`;
  const boss = await client(base).as("national").catch(() => null); if (mode && boss) await boss.post("/api/mode", { mode });
  door.stories = async (who = "supervisor-3") => { const c = await client(base).as(who); return (await c.get("/api/stories?last=200")).json.stories.flatMap((s) => s.events).filter((x) => x.type === "report.received" && x.data.channel === "call"); };
  door.close = async () => { front.closeAllConnections(); front.close(); await e.stop(); rmSync(state, { recursive: true, force: true }); }; door.engine = e; door.off = () => e.stop("SIGTERM"); door.on = async () => { e = go(); await there(); }; return door; // off and on again with the same data
}
export function client(base) {
  let cookie = null;
  const ask = async (path, body, headers = {}) => { const r = await fetch(base + path, { method: body ? "POST" : "GET", headers: { ...(cookie && { cookie }), ...(body && { origin: base, "content-type": "application/json" }), ...headers }, body: body && JSON.stringify(body) }), text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* a page */ } return { status: r.status, json, text, headers: r.headers }; };
  const me = { get: (p) => ask(p), post: (p, b, h) => ask(p, b, h), async as(person) { const r = await ask("/api/sign-in", { person }); if (r.status !== 200) throw new Error(`sign-in ${r.status}`); cookie = r.headers.get("set-cookie").split(";")[0]; return me; }, get cookie() { return cookie; } }; return me;
}
export async function call(door, env = {}, state = mkdtempSync(join(tmpdir(), "call-state-")), given = null) {
  const p = given ? new URL(given).port : await port(), base = `http://127.0.0.1:${p}`, s = run(join(HERE, "../server.mjs"), { CALL_PORT: String(p), CALL_STATE: state, CALL_ENGINE: door.url, CALL_PACE: "1", CALL_RETRY_MS: "300", ...env });
  await until(async () => { if (s.child.exitCode !== null) throw new Error(s.out); try { return (await (await fetch(`${base}/health`)).json()).name === "call-page" && s.out.includes(base); } catch { return false; } }, 40_000, "the call server didn't start");
  return { base, state, server: s, client: () => client(base), async close() { await s.stop(); rmSync(state, { recursive: true, force: true }); } };
}
/** A caller: starts a call, follows it, does things. `view` is always the latest the page would see. */
export async function caller(base, { person = "supervisor-3", place = "Zemebodor/Belepim/Belozu", typing = false } = {}) {
  const c = await client(base).as(person), r = await c.post("/api/calls", { place, typing, told: "all" }); if (r.status !== 201) return { refused: r };
  const path = `/api/calls/${r.json.call}`, stop = new AbortController(), me = { cookie: c.cookie, view: null, all: "", started: r.json, act: (what, text) => c.post(path, { do: what, text }), drop: () => stop.abort() };
  const s = await fetch(`${base + path}/stream`, { headers: { cookie: c.cookie }, signal: stop.signal }); (async () => { let rest = ""; try { for await (const b of s.body.pipeThrough(new TextDecoderStream())) { me.all += b; rest += b; const m = rest.split("\n\n"); rest = m.pop(); for (const x of m) if (x.startsWith("data: ")) me.view = JSON.parse(x.slice(6)); } } catch { /* dropped */ } })();
  me.until = (f, ms) => until(() => me.view && f(me.view), ms, `last: ${JSON.stringify(me.view)?.slice(0, 600)}`); me.phase = (p, ms) => me.until((v) => v.phase === p, ms); return me;
}
