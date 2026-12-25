// A health check that can't be loaded (a file missing, empty or cut off) stops no engine: it starts, says so, and nothing that somebody wrote goes to a model. In a copy of all files.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { pick } from "./port.mjs";

const HOME = join(import.meta.dirname, "../.."), CASE = join(HOME, "../.."), wait = (ms) => new Promise((r) => setTimeout(r, ms));

for (const [what, file, text] of [["no list of words", "health-words.mjs", null], ["a list of words cut off", "health-words.mjs", 'export const SMALL = new Set(["a"'], ["an empty check", "health.mjs", ""]]) test(`the engine starts with ${what}, says so, and keeps every report from the model`, async (t) => {
  const box = realpathSync(mkdtempSync(join(tmpdir(), "engine-check-"))), engine = join(box, "platform/engine"), access = join(box, "platform/access"), share = join(box, "services/share"), port = await pick(); let child, out = "", ended = false;
  t.after(async () => { if (child && !ended) { child.kill("SIGKILL"); while (!ended) await wait(50); } rmSync(box, { recursive: true, force: true }); });
  for (const d of [engine, access, share]) mkdirSync(d, { recursive: true });
  for (const f of ["index.mjs", "package.json", "core", "gate", "agents", "ui"]) cpSync(join(HOME, f), join(engine, f), { recursive: true });
  for (const f of ["package.json", "policy.yaml", "policy.schema.json", "lib"]) cpSync(join(CASE, "platform/access", f), join(access, f), { recursive: true, dereference: true });
  chmodSync(join(access, "policy.yaml"), 0o600);
  for (const f of readdirSync(join(CASE, "services/share")).filter((f) => f.endsWith(".mjs"))) cpSync(join(CASE, "services/share", f), join(share, f));
  symlinkSync(join(HOME, "node_modules"), join(engine, "node_modules")); symlinkSync(join(CASE, "platform/access/node_modules"), join(access, "node_modules"));
  symlinkSync(join(CASE, "platform/identity"), join(box, "platform/identity")); symlinkSync(join(CASE, "ui"), join(box, "ui")); cpSync(join(CASE, "app/catalogue/figures.mjs"), join(box, "app/catalogue/figures.mjs"));
  mkdirSync(join(box, "names")); writeFileSync(join(box, "names/A.json"), '{"people": [{"name": "Aminata"}]}');
  const broken = join(share, file); assert.ok(realpathSync(broken).startsWith(`${box}/`)); if (text === null) rmSync(broken); else writeFileSync(broken, text);

  child = spawn(process.execPath, ["index.mjs"], { cwd: engine, env: { PATH: process.env.PATH, NAMES_LIST: join(box, "names"), ENGINE_PORT: String(port), ENGINE_STATE: join(box, "state"), ENGINE_THINK: "stand-in" } });
  for (const s of [child.stdout, child.stderr]) s.on("data", (d) => { out += d; }); child.on("exit", () => { ended = true; });
  const health = () => fetch(`http://127.0.0.1:${port}/health`).then((r) => r.json(), () => null); let h = null;
  for (const end = Date.now() + 60_000; !(h?.ok && h.behind);) { if (ended) assert.fail(`the engine ended: ${out.slice(-600)}`); if (Date.now() > end) assert.fail(`not said within a minute: ${JSON.stringify(h)}`); await wait(200); h = await health(); }
  assert.ok(h.behind.some((x) => /health check is missing or can't be loaded/.test(x)), JSON.stringify(h.behind));
  process.env.NAMES_LIST = join(box, "names"); const { mayGo } = await import(pathToFileURL(join(engine, "agents/keep.mjs")).href);
  assert.throws(() => mayGo({ type: "stock.reported", source: "capture", place: "A", data: { text: "The road is blocked" } }, { outside: "The road is blocked" }), (e) => e.sign === "doubtful");
});
