// For tests: this service follows a changed copy of the access policy, in a folder of its own.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { POLICY_FILE } from "../../../platform/access/lib/policy.mjs";
import { useFiles } from "../rules.mjs";

const dir = mkdtempSync(join(tmpdir(), "share-pr-"));
/** The rights of this policy, never of a compiled file that happens to lie on this machine. */
export const follow = (t, name, change = (text) => text) => {
  const from = readFileSync(POLICY_FILE, "utf8"), text = change(from), policy = join(dir, `${name}.yaml`); if (name !== "as-it-is") assert.notEqual(text, from, "the policy was not changed");
  assert.equal(realpathSync(dir), join(realpathSync(tmpdir()), dir.split("/").at(-1)), "only ever in a folder of its own");
  writeFileSync(policy, text); useFiles({ policy, applied: join(dir, "none.json") }); t.after(() => useFiles());
};
