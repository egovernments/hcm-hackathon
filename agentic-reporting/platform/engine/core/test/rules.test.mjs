// Access rules published while the engine runs, with a new reader the running engine doesn't have. In a copy of all files.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { watchRules } from "../rules.mjs";
import { pick } from "./port.mjs";

const HOME = join(import.meta.dirname, "../.."), CASE = join(HOME, "../.."), wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, find, ms = 60_000) { for (const end = Date.now() + ms; ;) { const x = await find(); if (x) return x; if (Date.now() > end) assert.fail(`not within ${ms / 1000} s: ${what}`); await wait(200); } }

test("rules and reader published together: refused, said so, restarted by itself, and everybody is still signed in", async (t) => {
  const box = mkdtempSync(join(tmpdir(), "engine-rules-")), access = join(box, "platform/access"), engine = join(box, "platform/engine"), share = join(box, "services/share");
  for (const d of [join(access, "compiled"), engine, share]) mkdirSync(d, { recursive: true });
  for (const f of ["index.mjs", "package.json", "core", "gate", "agents", "ui"]) cpSync(join(HOME, f), join(engine, f), { recursive: true });
  for (const f of ["package.json", "policy.yaml", "policy.schema.json", "lib", "compiled/share-rights.json"].filter((x) => existsSync(join(CASE, "platform/access", x)))) cpSync(join(CASE, "platform/access", f), join(access, f), { recursive: true });
  /** Only ever a file in this test's own folder: through a link a test once wrote broken rules into live (23 December). */
  const own = (name) => { const f = realpathSync(join(access, name)); assert.ok(f.startsWith(`${realpathSync(box)}/`), `${f} is outside the test's own folder`); return f; };
  chmodSync(own("policy.yaml"), 0o600); // the live one may be write-protected, and the copy takes that over
  for (const f of readdirSync(join(CASE, "services/share")).filter((f) => f.endsWith(".mjs"))) cpSync(join(CASE, "services/share", f), join(share, f));
  symlinkSync(join(HOME, "node_modules"), join(engine, "node_modules")); symlinkSync(join(CASE, "platform/access/node_modules"), join(access, "node_modules"));
  symlinkSync(join(CASE, "platform/identity"), join(box, "platform/identity")); symlinkSync(join(CASE, "ui"), join(box, "ui"));
  const port = await pick(), B = `http://127.0.0.1:${port}`; let child, out = "", ended = null;
  const run = () => { ended = null; child = spawn(process.execPath, ["index.mjs"], { cwd: engine, env: { PATH: process.env.PATH, ENGINE_PORT: String(port), ENGINE_STATE: join(box, "state"), ENGINE_THINK: "stand-in", ENGINE_RESTART: "on" } }); child.stdout.on("data", (d) => { out += d; }); child.stderr.on("data", (d) => { out += d; }); child.on("exit", (code) => { ended = { code }; }); };
  t.after(async () => { if (!ended) { child.kill("SIGKILL"); await until("the end", () => ended); } rmSync(box, { recursive: true, force: true }); });
  const health = () => fetch(`${B}/health`).then((r) => r.json(), () => null);
  const well = () => until("a healthy engine", async () => { if (ended) assert.fail(out); return (await health())?.ok; });
  const signIn = (person) => fetch(`${B}/api/sign-in`, { method: "POST", headers: { origin: B, "content-type": "application/json" }, body: JSON.stringify({ person }) });
  const publish = (name, change) => { const f = own(name), text = readFileSync(f, "utf8"), next = change(text); assert.notEqual(next, text); writeFileSync(f, next); return text; };

  run(); await well();
  const s = await signIn("supervisor"), cookie = s.headers.get("set-cookie").split(";")[0]; assert.equal(s.status, 200);

  // A mistake in the rules, the same reader: nobody gets in, /health says so, and a restart wouldn't help.
  const good = publish("policy.yaml", (x) => `${x}\nnobody_knows_this: 1\n`);
  assert.equal((await signIn("national")).status, 503);
  const bad = await until("/health says it isn't well", async () => { const h = await health(); return h && !h.ok && h; }); assert.match(bad.reason, /everything is refused/);
  await wait(6000); assert.equal(ended, null, out);
  writeFileSync(own("policy.yaml"), good); await well(); assert.equal((await signIn("national")).status, 200);

  // The publication of that morning: the rules carry something new that only the new reader knows.
  publish("policy.schema.json", (x) => { const j = JSON.parse(x); j.required.push("new_part"); j.properties.new_part = { type: "string" }; return JSON.stringify(j); });
  publish("policy.yaml", (x) => `${x}\nnew_part: here\n`);
  assert.equal((await signIn("national")).status, 503); assert.equal((await health()).ok, false);
  await until("the engine ends by itself", () => ended); assert.equal(ended.code, 75, out);
  run(); await well();
  for (const p of ["national", "supervisor", "partner"]) assert.equal((await signIn(p)).status, 200);
  assert.equal((await fetch(`${B}/api/stories`, { headers: { cookie } })).status, 200); // signed in before, and still
  await wait(6000); assert.equal(ended, null, out); // once is enough
});

test("no restart in the middle of a publication, none for rules nobody can read, and one only", async () => {
  let reader = "a", rules = "1", can = true, restarts = 0, asked = 0;
  const w = watchRules({ restart: () => { restarts++; }, say() {}, reader: () => reader, rules: () => rules, startedWith: "a", load() { if (rules !== "1") throw new Error("x"); }, canRead: async () => { asked++; return can; } });
  await w.look(); await w.look(); assert.deepEqual([restarts, w.problem()], [0, null]);
  rules = "2"; await w.look(); await w.look(); assert.equal(asked, 0); assert.match(w.problem(), /can't be used/);
  reader = "b"; await w.look(); rules = "3"; await w.look(); assert.equal(asked, 0); // still being written
  can = false; await w.look(); await w.look(); assert.deepEqual([asked, restarts], [1, 0]);
  can = true; rules = "4"; await w.look(); await w.look(); await w.look(); assert.deepEqual([asked, restarts], [2, 1]); assert.match(w.problem(), /restarted/);
});
