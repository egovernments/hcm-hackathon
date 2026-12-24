// refresh.sh: new data must reach the people's database and the reports' database, and the command must end red when either was left behind.
// Every step is a stand-in in a folder of its own: no service, no real data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Runs refresh.sh. `fail`: the step that goes wrong. `during`: shell lines while the reports are loaded. */
function run({ fail = "none", during = "", args = [] } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hack-refresh-"))), at = (p) => join(root, p);
  try {
    for (const d of ["bin", "app/data", "platform/warehouse", "platform/access", "platform/storage/state"]) mkdirSync(at(d), { recursive: true });
    const script = (p, text) => { assert.ok(at(p).startsWith(root)); writeFileSync(at(p), text); chmodSync(at(p), 0o755); };
    script("platform/warehouse/refresh.sh", readFileSync(join(import.meta.dirname, "../refresh.sh"), "utf8"));
    script("bin/node", `#!/bin/bash\necho "$1 $2" >> "${at("log")}"\ncase "$1" in reporting.mjs) cp "$2" "${at("loaded")}"; ${during || ":"};; esac\n[ "$1" != "${fail}" ]\n`);
    script("platform/access/access", `#!/bin/bash\necho "access $1" >> "${at("log")}"\n`);
    writeFileSync(at("app/data/reporting.duckdb"), "new data");
    const r = spawnSync("bash", [at("platform/warehouse/refresh.sh"), ...args], { encoding: "utf8", env: { ...process.env, PATH: `${at("bin")}:${process.env.PATH}`, DATA: at("app/data/reporting.duckdb") } });
    const read = (p) => { try { return readFileSync(at(p), "utf8"); } catch { return ""; } };
    return { code: r.status, says: r.stdout + r.stderr, steps: read("log").split("\n").filter(Boolean), loaded: read("loaded") };
  } finally { rmSync(root, { recursive: true, force: true }); }
}
const place = (r, step) => r.steps.findIndex((s) => s.startsWith(step));

test("both databases are loaded, then compared with the same copy of the file", () => {
  const r = run(); assert.equal(r.code, 0, r.says); assert.match(r.says, /All done, for people and for the reports/);
  const order = ["../storage/preflight.mjs", "../storage/export.mjs", "load.mjs", "reporting.mjs", "access apply", "same-copies.mjs"].map((s) => place(r, s));
  assert.ok(!order.includes(-1), r.steps.join(", ")); assert.deepEqual(order, [...order].sort((a, b) => a - b)); assert.equal(r.loaded, "new data");
  assert.equal(r.steps[place(r, "reporting.mjs")].split(" ")[1], r.steps[place(r, "same-copies.mjs")].split(" ")[1]); assert.doesNotMatch(r.steps[place(r, "reporting.mjs")], /app\/data/);
});
test("the reports' load fails: red, and the rules are applied all the same", () => { const r = run({ fail: "reporting.mjs" }); assert.equal(r.code, 1); assert.match(r.says, /PROBLEM in: reports\..*may still show the old data/); assert.ok(place(r, "access apply") > 0); });
test("the copies differ: red", () => { const r = run({ fail: "same-copies.mjs" }); assert.equal(r.code, 1); assert.match(r.says, /PROBLEM in: copies\./); });
test("the file changes while it runs: red", () => { const r = run({ during: 'echo newer > "$DATA"' }); assert.equal(r.code, 1); assert.match(r.says, /changed while this ran/); });
test("the people's load fails: nothing after it runs", () => { const r = run({ fail: "load.mjs" }); assert.notEqual(r.code, 0); assert.equal(place(r, "reporting.mjs"), -1); });
test("check changes nothing", () => { const r = run({ args: ["check"] }); assert.equal(r.code, 0); assert.equal(r.steps.length, 1); });
