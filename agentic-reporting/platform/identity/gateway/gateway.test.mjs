// The door in front of a pretend tool that repeats the headers it received. Uses the storage client on its registered address, rewritten to a local port.
//   node --test platform/identity/gateway/gateway.test.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import net from "node:net";
import { after, before, test } from "node:test";
import { Browser, identity } from "../lib/node/test/browser.mjs";

const PUBLIC = process.env.FILES_URL ?? "http://127.0.0.1:8528";
let tool, door, local;
class Here extends Browser { go(url, ...a) { return super.go(String(url).replace(PUBLIC, local), ...a); } }
before(async () => {
  tool = http.createServer((q, r) => r.end(JSON.stringify(q.headers)));
  tool.on("upgrade", (q, s) => { s.write(`HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\nx-seen: ${q.headers["x-user"]}\r\n\r\n`); s.end(); });
  await new Promise((r) => tool.listen(0, "127.0.0.1", r));
  const port = await new Promise((r) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
  local = `http://127.0.0.1:${port}`;
  door = spawn(process.execPath, [new URL("gateway.mjs", import.meta.url).pathname], { env: { ...process.env, CLIENT: "storage", PUBLIC_URL: PUBLIC, PORT: port, BIND: "127.0.0.1", UPSTREAM: `http://127.0.0.1:${tool.address().port}`, ROLES: "analyst,state", HEADERS: '{"x-user":"id","x-team":"roles"}' }, stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((r) => door.stdout.once("data", r));
});
after(() => { door.kill(); tool.close(); });

test("not signed in: a page goes to sign-in, anything else gets 401", async () => {
  assert.match((await new Here().go(`${PUBLIC}/x`)).text, /Choose your organisation/);
  assert.equal((await new Here().go(`${PUBLIC}/x`, { headers: { accept: "application/json", "x-user": "HCMDEMO.national" } })).status, 401);
});
test("the tool learns who it is, and a header sent by the person is thrown away", async () => {
  const b = new Here(); await b.signIn(`${PUBLIC}/auth/login?tenant=HCMDEMO`, "HCMDEMO", "analyst");
  const h = JSON.parse((await b.go(`${PUBLIC}/x`, { headers: { "x-user": "HCMDEMO.national", "X-Team": "national" } })).text);
  assert.deepEqual([h["x-user"], h["x-team"], h.cookie, h.authorization], ["HCMDEMO.analyst", "analyst", undefined, undefined]);
  const cookie = [...b.jar.get(new URL(local).host)].map((c) => c.join("=")).join("; ");
  const up = (origin) => new Promise((ok) => { const q = http.request(local, { headers: { connection: "Upgrade", upgrade: "websocket", cookie, origin } }); q.on("upgrade", (r, s) => { s.destroy(); ok(r.headers["x-seen"]); }); q.on("response", (r) => { r.resume(); ok(r.statusCode); }); q.on("error", () => ok("closed")); q.end(); });
  assert.equal(await up(PUBLIC), "HCMDEMO.analyst"); assert.equal(await up("http://evil.example"), 403);
});
test("a role that is not on the list, or two roles, is refused", async () => {
  for (const u of ["district", "two-roles"]) assert.equal((await new Here().signIn(`${PUBLIC}/auth/login?tenant=HCMDEMO`, "HCMDEMO", u)).status, 403, u);
});
test("a program can use a token instead", async () => {
  const r = await fetch(local, { headers: { authorization: `Bearer ${identity("token", "HCMDEMO", "analyst")}` } }); assert.equal((await r.json())["x-user"], "HCMDEMO.analyst");
  assert.equal((await fetch(local, { headers: { authorization: "Bearer a.b.c" } })).status, 401);
});
