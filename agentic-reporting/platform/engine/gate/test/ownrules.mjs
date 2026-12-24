// The access rules for a test that changes them: always a real file in a folder of its own. In a release policy.yaml is a link to live's rules,
// and copying a link gives another link: writing to it would change who may do what on the running system.
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { POLICY_FILE } from "../../../access/lib/policy.mjs";

/** -> the path of the copy */
export function ownRules(from = POLICY_FILE) {
  const file = join(realpathSync(mkdtempSync(join(tmpdir(), "gate-rules-"))), "policy.yaml");
  writeFileSync(file, readFileSync(from), { flag: "wx", mode: 0o600 }); chmodSync(file, 0o600);
  assert.equal(realpathSync(file), file, "the copy must be a file of its own"); assert.notEqual(file, realpathSync(from));
  return file;
}
