// What people called in: the campaign's own people see it for their own places, partners and administrators nothing, and nobody gets the exact time.
import assert from "node:assert/strict";
import test from "node:test";
import { canSee, claimsOf, loadPolicy, resolve, tableColumns } from "../lib/policy.mjs";
import { rowsSql } from "../lib/compile.mjs";

const P = loadPolicy(), T = "fact_call_report", INSIDE = { national: ["*"], state: ["Zemebodor"], district: ["Zemebodor/Belepim"], supervisor: ["Zemebodor/Belepim/Ward 1"], analyst: ["Zemebodor"] };
const has = ["tenantid", "campaign", "state", "lga", "ward", "date", "called_at", "called_hour", "caller_role", "kind", "confirmed", "outcome", "new_column"];
const who = (role, areas) => resolve(P, claimsOf({ tenant: "HCMDEMO", username: "x", roles: [role], areas, campaigns: ["*"] }, "HCMDEMO"), { now: new Date("2026-12-24T09:00:00Z") });
const KINDS = ["call_kind", "call_confirmed", "call_outcome"];

test("call reports: the campaign's own people, down to the ward", () => {
  for (const [role, areas] of Object.entries(INSIDE)) { const w = who(role, areas); assert.ok(w.ok, `${role}: ${w.text}`); for (const split of [...KINDS, "ward"]) assert.ok(canSee(P, w, { measure: "calls", splits: [split] }).ok, `${role} by ${split}`); }
});
test("call reports: partners and administrators get nothing, neither the number nor the table", () => {
  for (const [role, areas] of [["partner", ["Zemebodor"]], ["admin", []]]) { const w = who(role, areas); for (const split of [[], ["state"], ...KINDS.map((k) => [k])]) assert.equal(canSee(P, w, { measure: "calls", splits: split }).ok, false, `${role} by ${split}`); assert.equal(tableColumns(P, "HCMDEMO", role, T, has), null, role); }
});
test("call reports: no table tool gives the exact time, the hour or the caller's role", () => {
  for (const role of Object.keys(INSIDE)) { const c = tableColumns(P, "HCMDEMO", role, T, has); assert.ok(c.includes("date") && c.includes("kind"), role); for (const k of ["called_at", "called_hour", "caller_role"]) assert.ok(!c.includes(k), `${role} gets ${k}`); }
});
test("call reports: neither the hour nor the caller's role can be asked for, by anybody", () => {
  for (const [role, areas] of Object.entries(INSIDE)) for (const split of ["call_hour", "caller_role", "called_at"]) assert.equal(canSee(P, who(role, areas), { measure: "calls", splits: [split] }).ok, false, `${role} by ${split}`);
});
test("call reports: rows of one's own places only", () => {
  assert.match(rowsSql(P, who("district", INSIDE.district), has), /state = 'Zemebodor' AND lga = 'Belepim'/); assert.match(rowsSql(P, who("supervisor", INSIDE.supervisor), has), /ward = 'Ward 1'/); // a call that names only the district has no ward, so a supervisor doesn't get it
});
