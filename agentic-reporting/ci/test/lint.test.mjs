// The lint rules catch the faults they are there for: each one is planted in a file of its own, and a clean file passes.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const CI = join(import.meta.dirname, "..");
const lint = (code) => {
  const dir = mkdtempSync(join(tmpdir(), "lint-"));
  try {
    writeFileSync(join(dir, "a.mjs"), code);
    const r = spawnSync(join(CI, "node_modules/.bin/oxlint"), ["-c", join(CI, "../.oxlintrc.json"), "--deny-warnings", "--format=unix", dir], { encoding: "utf8" });
    if (r.error) throw r.error;
    return { status: r.status, said: r.stdout };
  } finally { rmSync(dir, { recursive: true }); }
};
const FAULTS = {
  "no-unused-vars": "const left = 1;",
  "no-undef": "export const f = () => missing(1);",
  "no-unreachable": "export function f(x) { return x; f(1); }",
  "no-const-assign": "const a = 1; a = 2; export { a };",
  "no-fallthrough": "export function f(x) { switch (x) { case 1: f(2); case 2: return 1; default: return 0; } }",
  "array-callback-return": "export const f = (l) => l.map((x) => { if (x) return 1; });",
  "no-unused-expressions": "export function f(x) { x === 1; }",
  "eqeqeq": "export const f = (x) => x == 1;",
  "preserve-caught-error": 'export function f(g) { try { g(); } catch (e) { throw new Error("no: " + e.message); } }',
};
for (const [rule, code] of Object.entries(FAULTS)) test(`${rule} is caught`, () => {
  const r = lint(code + "\n");
  assert.notEqual(r.status, 0); assert.match(r.said, new RegExp(`\\(${rule}\\)`));
});
test("a file without a fault passes, with what we allow", () => {
  const r = lint("export function f(x, unusedArgument) { if (x == null) return 0; try { x(); } catch {} x.a && x.b(); return 1; }\n");
  assert.equal(r.status, 0, r.said);
});
