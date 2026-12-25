// An access administrator may set up reports, and gets no figure by it anywhere.
import assert from "node:assert/strict"; import { test } from "node:test"; import { readFileSync } from "node:fs"; import { join } from "node:path";
import { ROOT, canDo, canSee, foldersOf, loadPolicy, parsePolicy, resolve, tableColumns } from "../lib/policy.mjs"; import { setupRights } from "../lib/setup.mjs"; import { compileShare } from "../lib/tool-share.mjs"; import { compileLenspack, headersFor } from "../lib/tool-lenspack.mjs"; import { applyChange } from "../lib/change.mjs";
const P = loadPolicy(), NOW = new Date("2026-08-01T00:00:00Z"), text = readFileSync(join(ROOT, "policy.yaml"), "utf8"), T = "HCMDEMO", MAY = ["manage_people", "propose_access_change", "approve_access_change", "setup_without_figures"];
const who = (role, areas = ["*"], more = {}) => resolve(P, { tenant: T, preferred_username: role, realm_access: { roles: [role] }, areas, campaigns: ["*"], ...more }, { now: NOW }), admin = who("admin", []);
test("the administrator may do four things, and none of them opens a number", () => {
  assert.ok(admin.ok); assert.equal(admin.version, "none"); assert.deepEqual(Object.keys(P.data.actions).filter((a) => canDo(P, admin, a).ok).sort(), [...MAY].sort());
  for (const m of Object.values(P.data.measures).flatMap((g) => g.keys)) assert.equal(canSee(P, admin, { measure: m }).ok, false, m);
  for (const t of Object.keys(P.data.tables)) assert.ok(!tableColumns(P, T, "admin", t, ["tenantid", "campaign", "state", "lga", "ward", "treated"])?.length, t);
  for (const b of Object.keys(P.data.files)) assert.deepEqual(foldersOf(P, admin, b), [], b);
});
test("no tool gets a role for the administrator", () => {
  assert.equal(headersFor(P, admin), null); for (const x of Object.values(compileShare(P))) if (x?.roles) assert.ok(!Object.hasOwn(x.roles, "admin"));
  for (const x of compileLenspack(P, T).config.packs) assert.ok(!x.access.some((r) => r.match.role === "admin"));
});
test("what may be offered: the campaign team's roles, the campaigns, no conditions, no partners, not themselves", () => {
  const r = setupRights(P, admin); assert.ok(r.ok); assert.deepEqual(r.sendTo.map((x) => x.role).sort(), ["analyst", "district", "national", "state", "supervisor"]); assert.equal(r.conditions, false); assert.deepEqual(r.campaigns, Object.keys(P.data.tenants[T].campaigns));
});
test("nobody else gets it, and anything missing means no", () => {
  for (const [role, area] of [["national", ["*"]], ["state", ["A"]], ["district", ["A/B"]], ["supervisor", ["A/B/C"]], ["analyst", ["A"]], ["partner", ["A"]]]) { const w = who(role, area); assert.ok(w.ok, role); assert.equal(setupRights(P, w).ok, false, role); }
  for (const w of [undefined, null, {}, { ok: true }, { ok: true, version: "none" }, { ok: false, version: "none" }, who("admin", [], { tenant: "NOBODY" }), who("admin", [], { realm_access: { roles: [] } }), who("minister")]) assert.equal(setupRights(P, w).ok, false);
  const two = resolve(P, { tenant: T, preferred_username: "x", realm_access: { roles: ["admin", "partner"] }, areas: ["A"], campaigns: ["*"] }, { now: NOW }); assert.equal(setupRights(P, two).ok, false);
});
test("the file can't give the administrator an action that shows a number, nor this one to somebody who sees numbers", () => {
  const add = (action, role) => text.replace(new RegExp(`(\\n  ${action}:.*\\n    label: .*\\n    who: \\[)`), `$1${role}, `);
  for (const a of ["view", "build", "schedule", "schedule_for_others", "export_pdf", "see_sql", "download_dataset", "open_test_inbox"]) { const t = add(a, "admin"); assert.notEqual(t, text, a); assert.throws(() => parsePolicy(t), /sees no numbers/, a); }
  const t = add("setup_without_figures", "national"); assert.notEqual(t, text); assert.throws(() => parsePolicy(t), /only for a role that sees none/);
});
test("the console can take it away, and can't give the administrator more", () => {
  assert.throws(() => applyChange(P, { kind: "action", action: "setup_without_figures", role: "admin", allow: false }), /nobody could do it|condition/);
  assert.throws(() => applyChange(P, { kind: "action", action: "view", role: "admin", allow: true }), /no campaign numbers/);
  assert.throws(() => applyChange(P, { kind: "action", action: "setup_without_figures", role: "national", allow: true }));
});
