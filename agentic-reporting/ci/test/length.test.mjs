import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { LIST, MOST, length, lowered, problems } from "../length.mjs";

test("empty lines don't count, and joining lines doesn't make a file shorter", () => {
  assert.equal(length("a\n\n  \nb\n"), 2); assert.equal(length("x".repeat(120)), 1); assert.equal(length("x".repeat(121)), 2);
  const line = "x".repeat(120); assert.equal(length(Array(5).fill(line).join("\n")), length(Array(5).fill(line).join("")));
});
test("a file that isn't in the list may have 400 lines, not 401", () => {
  assert.equal(MOST, 400); assert.deepEqual(problems({ a: 400 }, {}), []); assert.match(problems({ a: 401 }, {}).join(), /^a has 401 lines/);
  assert.equal(problems({ constructor: 401 }, {}).length, 1);
});
test("a listed file may only get shorter, and the list follows", () => {
  assert.deepEqual(problems({ a: 500 }, { a: 500 }), []); assert.match(problems({ a: 501 }, { a: 500 }).join(), /^a grew from 500 to 501/);
  assert.match(problems({ a: 499 }, { a: 500 }).join(), /^a is shorter now/); assert.match(problems({}, { a: 500 }).join(), /^a is in the list but not here/);
});
test("--write never raises a number and never adds a file", () => {
  assert.deepEqual(lowered({ a: 600, b: 450, c: 400, new: 900 }, { a: 500, b: 500, c: 500, gone: 500 }), { a: 500, b: 450 });
});
test("the command itself: only code that git knows, and any finding fails it", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "length-")), put = (f, n) => writeFileSync(join(dir, f), "x\n".repeat(n)), git = (...a) => execFileSync("git", ["-C", dir, ...a]); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = (...a) => { try { execFileSync(process.execPath, [fileURLToPath(new URL("../length.mjs", import.meta.url)), ...a], { cwd: dir, stdio: "pipe" }); return ""; } catch (e) { return `${e.status} ${e.stderr}`; } };
  git("init", "-q"); mkdirSync(join(dir, "ci")); writeFileSync(join(dir, LIST), JSON.stringify({ "old.py": 600 })); put("old.py", 600); put("data.json", 900); put("notes.md", 900); git("add", "-A"); put("not-added.js", 900); assert.equal(run(), "");
  put("start", 0); writeFileSync(join(dir, "start"), "#!/bin/bash\n" + "x\n".repeat(400)); git("add", "start"); assert.match(run(), /^1 start has 401 lines/); assert.match(run("--write"), /^1 start has 401 lines/); git("rm", "-q", "-f", "start");
  put("old.py", 601); assert.match(run("--write"), /^1 old\.py grew from 600 to 601/); put("old.py", 500); assert.match(run(), /^1 old\.py is shorter now/); assert.equal(run("--write"), ""); assert.deepEqual(JSON.parse(readFileSync(join(dir, LIST), "utf8")), { "old.py": 500 });
  put("old.py", 501); assert.match(run(), /^1 old\.py grew from 500 to 501/);
});
