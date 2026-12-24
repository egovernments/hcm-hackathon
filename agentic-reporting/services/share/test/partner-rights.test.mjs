// Who makes partner versions follows the access policy: "share_with_partners" in platform/access/policy.yaml.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { POLICY_FILE } from "../../../platform/access/lib/policy.mjs";
import { paperSpec } from "../../../ui/app/server/from-template.mjs";
import { forFile } from "../engine.mjs";
import { makeLens } from "../lens.mjs";
import * as P from "../policy.mjs";
import { useFiles } from "../rules.mjs";

const dir = mkdtempSync(join(tmpdir(), "share-pr-")), lens = makeLens(), version = (audience) => ({ spec: { audience, subtitle: "", sections: [] }, limits: [], forPartner: audience === "partner" });
/** Whether this role reads figures at the partners' address, and whom its file of a partner version is for: as this service makes it, and as the app's reading page asks for it. */
const rights = (role) => { const who = P.person(role); return { asPartner: lens.asPartner(who, { audience: "partner" }), file: forFile(version("partner"), "*", who).audience, page: paperSpec({ spec: { audience: "partner" }, scoped: version("partner"), me: P.describe(who) }).audience }; };
/** The rights of this policy, never of a compiled file that happens to lie on this machine. */
const follow = (t, name, change = (text) => text) => {
  const from = readFileSync(POLICY_FILE, "utf8"), text = change(from), policy = join(dir, `${name}.yaml`); if (name !== "as-it-is") assert.notEqual(text, from, "the policy was not changed");
  assert.equal(realpathSync(dir), join(realpathSync(tmpdir()), dir.split("/").at(-1)), "only ever in a folder of its own");
  writeFileSync(policy, text); useFiles({ policy, applied: join(dir, "none.json") }); t.after(() => useFiles());
};

for (const [role, want] of Object.entries({
  national: { asPartner: true, file: "partner", page: "partner" }, state: { asPartner: true, file: "partner", page: "partner" }, partner: { asPartner: false, file: "partner", page: "partner" },
  district: { asPartner: false, file: "internal", page: "internal" }, supervisor: { asPartner: false, file: "internal", page: "internal" }, analyst: { asPartner: false, file: "internal", page: "internal" },
})) test(`partner versions: ${role}`, (t) => {
  follow(t, "as-it-is"); assert.deepEqual(rights(role), want);
  assert.equal(lens.asPartner(P.person(role), { audience: "internal" }), false); assert.equal(forFile(version("internal"), "*", P.person(role)).audience, "internal");
});
test("partner versions: a changed policy is followed, both ways", (t) => {
  follow(t, "district-may", (s) => s.replace(/(district_may_send_to_partners:\n.*\n\s+now: )false/, "$1true")); assert.deepEqual(rights("district"), { asPartner: true, file: "partner", page: "partner" }); assert.deepEqual(rights("analyst"), { asPartner: false, file: "internal", page: "internal" });
  follow(t, "state-may-not", (s) => s.replace(/(share_with_partners:\n.*\n\s+who: \[national), state\]/, "$1]").replace(/(only: \{ national: "partner versions"), state: "partner versions" \}/, "$1 }")); assert.deepEqual(rights("state"), { asPartner: false, file: "internal", page: "internal" }); assert.deepEqual(rights("national"), { asPartner: true, file: "partner", page: "partner" });
});
