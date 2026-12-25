// The four lines and the 60 minutes belong to all call servers together.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeLimits } from "../lib/limits.mjs";

const folder = (t) => { const d = mkdtempSync(join(tmpdir(), "call-limits-")); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
/** Another server: runs `code` with `l` and stays until killed. */
const other = (t, dir, code) => new Promise((ok) => { const c = spawn(process.execPath, ["--input-type=module", "-e", `import { makeLimits } from ${JSON.stringify(new URL("../lib/limits.mjs", import.meta.url).href)}; const l = makeLimits(${JSON.stringify(dir)}); ${code}; setInterval(() => {}, 1000);`], { stdio: ["ignore", "pipe", "inherit"] }); t.after(() => c.kill("SIGKILL")); c.stdout.once("data", (d) => ok({ says: JSON.parse(d), kill: () => new Promise((r) => { c.once("exit", r); c.kill("SIGKILL"); }) })); });

test("two servers share the four lines and the minutes; a killed server gives its line back, but its minutes stay counted", async (t) => {
  const dir = folder(t), l = makeLimits(dir), o = await other(t, dir, `console.log(JSON.stringify(l.start("a")))`); assert.equal(o.says.seconds, 600); assert.deepEqual(l.state(), { free: 3, idle: false, seconds_left: 3000 });
  for (const x of ["b", "c", "d"]) assert.equal(l.start(x).seconds, 600); assert.deepEqual(l.start("e"), { refused: "busy" }); await o.kill(); assert.deepEqual(l.state(), { free: 1, idle: false, seconds_left: 1200 }); for (const x of ["b", "c", "d"]) l.end(x); const end = l.state(); assert.equal(end.free, 4); assert.equal(end.idle, true); assert.ok(end.seconds_left >= 2990 && end.seconds_left <= 3000);
});
test("many starts and ends in four servers at the same moment: nothing gets lost in the count", async (t) => {
  const dir = folder(t), all = await Promise.all([1, 2, 3, 4].map((k) => other(t, dir, `const m = makeLimits(${JSON.stringify(dir)}, { limit: { calls: 1e6, day: 1e9, call: 100, least: 1 } }); let bad = 0; for (let i = 0; i < 20; i++) if (m.start("${k}-" + i).seconds !== 100) bad++; for (let i = 0; i < 10; i++) m.end("${k}-" + i); console.log(bad)`))); const x = JSON.parse(readFileSync(join(dir, "minutes.json"), "utf8")); for (const o of all) { assert.equal(o.says, 0); await o.kill(); }
  assert.equal(Object.keys(x.open).length, 40); assert.ok(x.seconds >= 4000 && x.seconds <= 4000 + 40 * 30, String(x.seconds));
});
test("a lock left by a crash is cleared after five seconds; a fresh one refuses", (t) => {
  const dir = folder(t), l = makeLimits(dir), lock = join(dir, "minutes.json.lock"); writeFileSync(lock, ""); assert.deepEqual(l.start("a"), { refused: "record" }); const old = new Date(Date.now() - 6000); utimesSync(lock, old, old); assert.equal(l.start("a").seconds, 600);
});
