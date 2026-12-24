// Who makes partner versions follows the access policy: "share_with_partners" in platform/access/policy.yaml.
import test from "node:test";
import assert from "node:assert/strict";
import { forFile } from "../engine.mjs";
import { makeLens } from "../lens.mjs";
import * as P from "../policy.mjs";
import { follow } from "./policy-copy.mjs";

const lens = makeLens(), version = (audience) => ({ spec: { audience, subtitle: "", sections: [] }, limits: [], forPartner: audience === "partner" });
/** Whether this role reads figures at the partners' address, and whom its file of a partner version is for: as this service makes it. What the app's reading page asks for is tested beside the app. */
const rights = (role) => { const who = P.person(role); return { asPartner: lens.asPartner(who, { audience: "partner" }), file: forFile(version("partner"), "*", who).audience }; };

for (const [role, want] of Object.entries({
  national: { asPartner: true, file: "partner" }, state: { asPartner: true, file: "partner" }, partner: { asPartner: false, file: "partner" },
  district: { asPartner: false, file: "internal" }, supervisor: { asPartner: false, file: "internal" }, analyst: { asPartner: false, file: "internal" },
})) test(`partner versions: ${role}`, (t) => {
  follow(t, "as-it-is"); assert.deepEqual(rights(role), want);
  assert.equal(lens.asPartner(P.person(role), { audience: "internal" }), false); assert.equal(forFile(version("internal"), "*", P.person(role)).audience, "internal");
});
test("partner versions: a changed policy is followed, both ways", (t) => {
  follow(t, "district-may", (s) => s.replace(/(district_may_send_to_partners:\n.*\n\s+now: )false/, "$1true")); assert.deepEqual(rights("district"), { asPartner: true, file: "partner" }); assert.deepEqual(rights("analyst"), { asPartner: false, file: "internal" });
  follow(t, "state-may-not", (s) => s.replace(/(share_with_partners:\n.*\n\s+who: \[national), state\]/, "$1]").replace(/(only: \{ national: "partner versions"), state: "partner versions" \}/, "$1 }")); assert.deepEqual(rights("state"), { asPartner: false, file: "internal" }); assert.deepEqual(rights("national"), { asPartner: true, file: "partner" });
});
