// The SQL behind an answer: every role as the policy says, and nothing else in the explanation changes.
import assert from "node:assert/strict"; import { test } from "node:test";
import { loadPolicy, resolve } from "../lib/policy.mjs"; import { withoutStatement } from "../data-service/statement.mjs";
const P = loadPolicy(), who = (role, areas) => resolve(P, { tenant: "HCMDEMO", preferred_username: role, realm_access: { roles: [role] }, areas, campaigns: ["*"] }, { now: new Date("2026-08-01T00:00:00Z") });
const plain = { ok: true, source: "duckdb", entities: ["totals"], approximate: false }, full = { ...plain, sql: "SELECT 1 FROM t", native: "SELECT 1 FROM t" };
test("a partner gets the explanation without the statement, in neither field", () => assert.deepEqual(withoutStatement(P, who("partner", ["A"]), full), plain));
for (const [role, areas] of [["national", ["*"]], ["state", ["A"]], ["district", ["A/B"]], ["supervisor", ["A/B/C"]], ["analyst", ["A"]]]) test(`${role}: passed on as it came, with nothing added`, () => { assert.ok(who(role, areas).ok); assert.deepEqual(withoutStatement(P, who(role, areas), full), full); assert.deepEqual(withoutStatement(P, who(role, areas), plain), plain); });
test("a refusal stays as it is, and whoever has no access or isn't known gets no statement", () => {
  const no = { ok: false, code: "UNKNOWN_MEASURE", error: "x", key: "y" }; assert.deepEqual(withoutStatement(P, who("partner", ["A"]), no), no);
  for (const w of [who("admin", []), who("minister", ["*"]), undefined, null, {}]) assert.deepEqual(withoutStatement(P, w, full), plain);
});
