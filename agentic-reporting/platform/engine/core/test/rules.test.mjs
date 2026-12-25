// Access rules published while the engine runs, with a new reader the running engine doesn't have. In a copy of all files.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { watchRules } from "../rules.mjs";
import { pick } from "./port.mjs";

const HOME = join(import.meta.dirname, "../.."), CASE = join(HOME, "../.."), wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, find, ms = 60_000) { for (const end = Date.now() + ms; ;) { const x = await find(); if (x) return x; if (Date.now() > end) assert.fail(`not within ${ms / 1000} s: ${what}`); await wait(200); } }

test("rules and reader published together: refused, said so, restarted by itself, and everybody is still signed in", async (t) => {
  const box = mkdtempSync(join(tmpdir(), "engine-rules-")), access = join(box, "platform/access"), engine = join(box, "platform/engine"), share = join(box, "services/share");
  for (const d of [access, engine, share]) mkdirSync(d, { recursive: true });
  for (const f of ["index.mjs", "package.json", "core", "gate", "agents", "ui"]) cpSync(join(HOME, f), join(engine, f), { recursive: true });
  for (const f of ["package.json", "policy.yaml", "policy.schema.json", "lib"]) cpSync(join(CASE, "platform/access", f), join(access, f), { recursive: true, dereference: true }); // in a release the rules are a link to live's own
  /** Only ever a file in this test's own folder: through a link a test once wrote broken rules into live (23 December). */
  const own = (name) => { const f = realpathSync(join(access, name)); assert.ok(f.startsWith(`${realpathSync(box)}/`), `${f} is outside the test's own folder`); return f; };
  chmodSync(own("policy.yaml"), 0o600); // the live one may be write-protected, and the copy takes that over
  for (const f of readdirSync(join(CASE, "services/share")).filter((f) => f.endsWith(".mjs"))) cpSync(join(CASE, "services/share", f), join(share, f));
  symlinkSync(join(HOME, "node_modules"), join(engine, "node_modules")); symlinkSync(join(CASE, "platform/access/node_modules"), join(access, "node_modules"));
  symlinkSync(join(CASE, "platform/identity"), join(box, "platform/identity")); symlinkSync(join(CASE, "ui"), join(box, "ui")); cpSync(join(CASE, "app/catalogue/figures.mjs"), join(box, "app/catalogue/figures.mjs"));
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

test("a release with its own reader: new values count at once, a newer reader never comes by itself, and rules in a new form are refused as a whole", async (t) => {
  const box = realpathSync(mkdtempSync(join(tmpdir(), "engine-release-"))), live = join(box, "live"), mine = join(box, "release"), port = await pick(), B = `http://127.0.0.1:${port}`; let child, out = "", ended = false;
  for (const root of [live, mine]) {
    for (const d of ["platform/access/compiled", "platform/identity/lib/node", "services/share"]) mkdirSync(join(root, d), { recursive: true });
    for (const f of ["policy.schema.json", "package.json", "lib"]) cpSync(join(CASE, "platform/access", f), join(root, "platform/access", f), { recursive: true, dereference: true });
    for (const f of readdirSync(join(CASE, "services/share")).filter((f) => f.endsWith(".mjs"))) cpSync(join(CASE, "services/share", f), join(root, "services/share", f));
    for (const f of ["index.mjs", "page.mjs"]) cpSync(join(CASE, "platform/identity/lib/node", f), join(root, "platform/identity/lib/node", f));
    symlinkSync(join(CASE, "platform/access/node_modules"), join(root, "platform/access/node_modules"));
  }
  mkdirSync(join(mine, "platform/engine")); for (const f of ["index.mjs", "package.json", "core", "gate", "agents", "ui"]) cpSync(join(HOME, f), join(mine, "platform/engine", f), { recursive: true });
  symlinkSync(join(HOME, "node_modules"), join(mine, "platform/engine/node_modules")); symlinkSync(join(CASE, "ui"), join(mine, "ui")); cpSync(join(CASE, "app/catalogue/figures.mjs"), join(mine, "app/catalogue/figures.mjs"));
  cpSync(realpathSync(join(CASE, "platform/access/policy.yaml")), join(live, "platform/access/policy.yaml")); symlinkSync(join(live, "platform/access/policy.yaml"), join(mine, "platform/access/policy.yaml"));
  const own = (name) => { const f = realpathSync(join(live, name)); assert.ok(f.startsWith(`${box}/`), `${f} is outside the test's own folder`); return f; }, rules = "platform/access/policy.yaml", good = readFileSync(own(rules), "utf8");
  const publish = (name, text) => { const f = own(name); writeFileSync(`${f}.new`, text); renameSync(`${f}.new`, f); }; // a new file in its place, like the console
  t.after(async () => { if (!ended) { child.kill("SIGKILL"); await until("the end", () => ended); } rmSync(box, { recursive: true, force: true }); });
  child = spawn(process.execPath, ["index.mjs"], { cwd: join(mine, "platform/engine"), env: { PATH: process.env.PATH, NAMES_LIST: join(box, "names"), ENGINE_PORT: String(port), ENGINE_STATE: join(box, "state"), ENGINE_THINK: "stand-in", ENGINE_RESTART: "on" } });
  for (const s of [child.stdout, child.stderr]) s.on("data", (d) => { out += d; }); child.on("exit", () => { ended = true; });
  const health = () => fetch(`${B}/health`).then((r) => r.json(), () => null), signIn = (person) => fetch(`${B}/api/sign-in`, { method: "POST", headers: { origin: B, "content-type": "application/json" }, body: JSON.stringify({ person }) });
  const well = () => until("a healthy engine", async () => { if (ended) assert.fail(out); return (await health())?.ok; }), people = () => fetch(`${B}/api/people`).then((r) => r.text());
  await well(); assert.equal((await health()).behind, undefined); const before = await people();
  // Without the list of names no words go to a model. That is said, the engine still counts as well, and it ends by itself once the list is there.
  assert.match((await health()).without_model, /list of names can't be read/); assert.equal((await health()).ok, true);
  mkdirSync(join(box, "names")); writeFileSync(join(box, "names/A.json"), '{"people": [{"name": "Aminata"}]}'); assert.equal((await health()).without_model, undefined);

  // A new value: it counts without a restart. Nobody has compiled anything for it.
  const label = /label: "?District data officer"?/; assert.match(good, label); publish(rules, good.replace(label, 'label: "Officer with a new name"')); await until("the new name", async () => /Officer with a new name/.test(await people())); publish(rules, good); await until("the old name", async () => await people() === before);
  // The compiled file has no say, however wide it is.
  writeFileSync(join(mine, "platform/access/compiled/share-rights.json"), "{ everything: allowed"); assert.equal(await people(), before);
  // A newer reader lies beside the rules: named, but no restart, and people go on working.
  publish("platform/access/lib/policy.mjs", `${readFileSync(own("platform/access/lib/policy.mjs"), "utf8")}\n// a repair\n`); assert.deepEqual(await until("what is behind", async () => (await health()).behind), ["the reader of the access rules"]);
  publish("platform/identity/lib/node/index.mjs", `${readFileSync(own("platform/identity/lib/node/index.mjs"), "utf8")}\n// a repair\n`); await until("the sign-in too", async () => (await health()).behind.length === 2);
  publish("services/share/health.mjs", `${readFileSync(own("services/share/health.mjs"), "utf8")}\n// a repair\n`); await until("the health check too", async () => (await health()).behind.includes("the health check"));
  // Beside the rules there may be no health check at all, or only one of its files: what isn't there is not newer.
  const beside = own("services/share"), theCheck = async () => (await health()).behind.includes("the health check"); rmSync(join(beside, "health.mjs")); await until("nothing newer without a check there", async () => !(await theCheck()));
  publish("services/share/health-words.mjs", `${readFileSync(own("services/share/health-words.mjs"), "utf8")}\n// a repair\n`); await until("a newer list of words alone", theCheck);
  rmSync(join(beside, "health-words.mjs")); await until("nothing lies there", async () => !(await theCheck())); assert.equal((await health()).behind.length, 2);
  // The list of words is part of the check: without it the check can't be loaded.
  const words = readFileSync(join(mine, "services/share/health-words.mjs")); rmSync(join(mine, "services/share/health-words.mjs")); await until("a missing list of words is named", async () => (await health()).behind.some((x) => /health check is missing/.test(x)));
  writeFileSync(join(mine, "services/share/health-words.mjs"), words); await until("the list is back", async () => !(await health()).behind.some((x) => /health check is missing/.test(x)));
  rmSync(join(mine, "services/share/health.mjs")); await until("a missing one is named", async () => (await health()).behind.some((x) => /health check is missing/.test(x))); assert.equal((await health()).behind.includes("the health check"), false);
  await wait(6000); assert.equal(ended, false, out); assert.equal((await health()).ok, true); assert.equal((await signIn("national")).status, 200);
  // Rules only that newer reader knows: nobody gets in, and it says why. Never read by half.
  const schema = JSON.parse(readFileSync(own("platform/access/policy.schema.json"), "utf8")); schema.properties.new_part = { type: "string" }; publish("platform/access/policy.schema.json", JSON.stringify(schema)); publish(rules, `${good}\nnew_part: here\n`);
  for (const p of ["national", "supervisor", "partner"]) assert.equal((await signIn(p)).status, 503); assert.equal((await health()).ok, false); await until("/health says what is needed", async () => /everything is refused.*new release/.test((await health()).reason)); await wait(5000); assert.equal(ended, false, out);
  publish(rules, good); await well(); assert.equal((await signIn("national")).status, 200);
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
