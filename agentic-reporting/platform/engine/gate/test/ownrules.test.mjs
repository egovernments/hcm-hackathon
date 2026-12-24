// A test must never write into live's access rules, also not from a release, where they are a link.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lstatSync, mkdtempSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ownRules } from "./ownrules.mjs";

test("a copy of the rules is a file of its own, also when they are a link", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "gate-live-"))), live = join(dir, "live.yaml"), link = join(dir, "policy.yaml"); writeFileSync(live, "version: 1\n", { mode: 0o444 }); symlinkSync(live, link);
  const mine = ownRules(link); assert.equal(lstatSync(mine).isSymbolicLink(), false); writeFileSync(mine, "version: 2\n");
  assert.equal(readFileSync(live, "utf8"), "version: 1\n"); assert.equal(lstatSync(live).mode & 0o777, 0o444);
});
test("no test of the engine copies the rules in another way", () => {
  const root = join(import.meta.dirname, "../.."), found = [];
  for (const part of ["core", "gate", "agents", "ui"]) for (const f of readdirSync(join(root, part), { recursive: true }).filter((f) => f.endsWith(".mjs") && !f.includes("node_modules") && !/ownrules/.test(f)))
    readFileSync(join(root, part, f), "utf8").split("\n").forEach((line, i) => { if (/\b(cp|cpSync|copyFile|copyFileSync)\([^;]*(POLICY_FILE|policy\.yaml)/.test(line) && !/dereference: true|cpSync\(realpathSync\(/.test(line)) found.push(`${part}/${f}:${i + 1}`); });
  assert.deepEqual(found, [], "use ownRules() from gate/test/ownrules.mjs");
});
