import { test } from "node:test"; import assert from "node:assert/strict"; import { may, tools } from "../lib/tools.mjs"; import { loadPolicy, resolve } from "../../access/lib/policy.mjs";
const P = loadPolicy(), who = (tenant, role, areas = ["*"]) => resolve(P, { tenant, preferred_username: "x", realm_access: { roles: [role] }, areas, campaigns: ["*"] }), here = who("HCMDEMO", "national"), there = who("HCMOTHER", "national");
test("whose data: a tool that names nothing opens for nobody, and a gate can't claim to separate tenants", () => {
  const t = { needs: "open_old_demos", gate: 1, tenants: ["HCMDEMO"] };
  assert.equal(may(P, here, t), true); assert.equal(may(P, there, t), false);
  for (const tenants of [undefined, null, [], "", "HCMDEMO", "separates", ["OTHER"]]) assert.equal(may(P, here, { ...t, tenants }), false, JSON.stringify(tenants));
  assert.equal(may(P, there, { needs: "view", tenants: "separates" }), true); assert.equal(may(P, here, { needs: "view" }), false);
  assert.equal(may(P, here, { ...t, needs: "no_such_action" }), false); assert.equal(may(P, { ok: false }, t), false); assert.equal(may(P, null, t), false);
});
test("links.json: every tool on the page says whose data it holds, and every action exists", () => {
  for (const t of tools()) { assert.ok(t.gate ? Array.isArray(t.tenants) && t.tenants.length : t.tenants === "separates" || Array.isArray(t.tenants), t.name); assert.ok(P.data.actions[t.needs], t.needs); assert.ok(t.gate || t.enter, t.name); }
});
