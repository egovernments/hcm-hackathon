// Whom the file of a partner version is for, as the reading page asks for it: the access policy decides, as in services/share/test/partner-rights.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import * as P from "../../../services/share/policy.mjs";
import { follow } from "../../../services/share/test/policy-copy.mjs";
import { paperSpec } from "../server/from-template.mjs";

const page = (role) => paperSpec({ spec: { audience: "partner" }, scoped: { spec: { audience: "partner", subtitle: "", sections: [] }, limits: [], forPartner: true }, me: P.describe(P.person(role)) }).audience;
for (const [role, want] of Object.entries({ national: "partner", state: "partner", partner: "partner", district: "internal", supervisor: "internal", analyst: "internal" })) test(`the page asks for a partner version: ${role}`, (t) => { follow(t, "as-it-is"); assert.equal(page(role), want); });
test("the page follows a changed policy, both ways", (t) => {
  follow(t, "district-may", (s) => s.replace(/(district_may_send_to_partners:\n.*\n\s+now: )false/, "$1true")); assert.deepEqual([page("district"), page("analyst")], ["partner", "internal"]);
  follow(t, "state-may-not", (s) => s.replace(/(share_with_partners:\n.*\n\s+who: \[national), state\]/, "$1]").replace(/(only: \{ national: "partner versions"), state: "partner versions" \}/, "$1 }")); assert.deepEqual([page("state"), page("national")], ["internal", "partner"]);
});
