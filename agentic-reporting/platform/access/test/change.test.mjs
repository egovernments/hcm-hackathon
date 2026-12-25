// A change to the policy, made in the console: one line, only what was chosen, and called "wider" unless it is proved narrower.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ChangeError, applyChange, compareRules, effects, peopleHit } from "../lib/change.mjs";
import { loadPolicy, parsePolicy, roleRules, setting } from "../lib/policy.mjs";

const P = loadPolicy();
const give = (action, role, on = P) => applyChange(on, { kind: "action", action, role, allow: true });
const take = (action, role, on = P) => applyChange(on, { kind: "action", action, role, allow: false });
const see = (what, group, role, show, on = P) => applyChange(on, { kind: "see", what, group, role, show });
const answer = (tenant, question, value, on = P) => applyChange(on, { kind: "answer", tenant, question, value });
const linesChanged = (a, b) => {
  const x = a.text.split("\n"), y = b.text.split("\n");
  assert.equal(x.length, y.length, "no line is added or lost");
  return x.flatMap((l, i) => (l === y[i] ? [] : [i + 1]));
};

test("giving an action changes one line and one role, and counts as wider", () => {
  const c = give("run_sql", "national");
  assert.deepEqual(linesChanged(P, c.P), [c.line]);
  assert.deepEqual(c.P.data.actions.run_sql.who, ["national", "analyst"]);
  const { gains, losses, wider } = compareRules(P, c.P);
  assert.equal(wider, true);
  assert.deepEqual(losses, []);
  assert.deepEqual(gains.map((g) => [g.tenant, g.role, g.text]), Object.keys(P.data.tenants).map((t) => [t, "national", "Write and run SQL"]));
});

test("taking an action away is narrower, and only that", () => {
  const c = take("schedule", "partner"), { gains, losses, wider } = compareRules(P, c.P);
  assert.equal(roleRules(c.P, "HCMDEMO", "partner").actions.schedule.ok, false);
  assert.equal(wider, false);
  assert.deepEqual(gains, []);
  assert.deepEqual(new Set(losses.map((l) => `${l.role} ${l.text}`)), new Set(["partner Schedule a report to themselves"]));
});

test("a change that says nothing sensible is refused", () => {
  const refused = {
    "no change at all": null,
    "a kind that doesn't exist": { kind: "tenant" },
    "an unknown action": { kind: "action", action: "fly", role: "state", allow: true },
    "an action named like a built-in": { kind: "action", action: "constructor", role: "state", allow: true },
    "an unknown role": { kind: "action", action: "view", role: "minister", allow: true },
    "a role named like a built-in": { kind: "action", action: "view", role: "__proto__", allow: true },
    "text instead of yes or no": { kind: "action", action: "run_sql", role: "state", allow: "yes" },
    "what the policy says already": { kind: "action", action: "view", role: "state", allow: true },
    "an unknown group": { kind: "see", what: "measures", group: "secrets", role: "partner", show: "shown" },
    "an unknown way to show it": { kind: "see", what: "measures", group: "stock", role: "partner", show: "blurred" },
    "a part of the policy that isn't measures or splits": { kind: "see", what: "columns", group: "nobody", role: "state", show: "shown" },
    "an unknown question": { kind: "answer", tenant: "HCMDEMO", question: "why", value: true },
    "an unknown tenant": { kind: "answer", tenant: "NOPE", question: "supervisor_covers", value: "lga" },
    "an answer nobody offered": { kind: "answer", tenant: "HCMDEMO", question: "partner_smallest_count", value: 1 },
  };
  for (const [name, change] of Object.entries(refused)) assert.throws(() => applyChange(P, change), ChangeError, name);
  assert.throws(() => answer("HCMDEMO", "partner_smallest_count", 7), /isn't one of the answers/);
});

test("an administrator, who sees no numbers, is given none", () => {
  for (const action of ["view", "export_pdf", "run_sql", "download_dataset"]) assert.throws(() => give(action, "admin"), /no campaign numbers/, action);
  assert.throws(() => see("measures", "results", "admin", "never"), /no campaign numbers/);
});

test("an action keeps at least one role, and a condition isn't left without its role", () => {
  assert.throws(() => take("open_test_inbox", "national"), /nobody could do it/);
  assert.throws(() => take("approve_template", "state"), /has a condition/);
});

test("what partners see: opened is wider, closed is narrower", () => {
  const open = see("measures", "side_effects", "partner", "area_totals"), opened = compareRules(P, open.P);
  assert.equal(roleRules(open.P, "HCMDEMO", "partner").measures.side_effects.how, "area_totals");
  assert.equal(opened.wider, true);
  assert.ok(opened.gains.every((g) => g.role === "partner"));
  assert.equal(compareRules(open.P, see("measures", "side_effects", "partner", "shown", open.P).P).wider, true, "from area totals to everything is wider too");
  const shut = see("measures", "children", "partner", "never");
  assert.equal(roleRules(shut.P, "HCMDEMO", "partner").measures.children_enrolled.how, "never");
  assert.equal(compareRules(P, shut.P).wider, false);
  assert.throws(() => see("splits", "days", "partner", "area_totals"), /nothing between/);
});

test("what the campaign team sees: hidden for one role only, and opened again", () => {
  const hide = see("measures", "stock", "state", "never");
  assert.equal(roleRules(hide.P, "HCMDEMO", "state").measures.closing_stock.how, "never");
  assert.equal(roleRules(hide.P, "HCMDEMO", "district").measures.closing_stock.how, "shown");
  assert.equal(compareRules(P, hide.P).wider, false);
  const back = see("measures", "stock", "state", "shown", hide.P);
  assert.equal(back.P.text, P.text);
  assert.equal(compareRules(hide.P, back.P).wider, true);
  assert.throws(() => see("measures", "stock", "state", "area_totals"), /for partners/);
  assert.match(see("splits", "distributors", "national", "shown").title, /rows in the data too/);
});

test("an open question is answered for one tenant, and the shared answer stays", () => {
  const c = answer("HCMOTHER", "partner_smallest_count", 5);
  assert.equal(c.shared, false);
  assert.deepEqual(["HCMOTHER", "HCMDEMO"].map((t) => setting(c.P, t, "partner_smallest_count").value), [5, 10]);
  const { gains, wider } = compareRules(P, c.P);
  assert.equal(wider, true);
  assert.deepEqual(gains.map((g) => [g.tenant, g.role]), [["HCMOTHER", "partner"]]);
  const back = answer("HCMOTHER", "partner_smallest_count", 10, c.P);
  assert.equal(back.P.text, P.text);
  assert.equal(compareRules(c.P, back.P).wider, false);
  assert.throws(() => answer("HCMOTHER", "partner_smallest_count", 10), /already says that/);
});

test("more places is wider, fewer is narrower, and a change nobody can judge counts as wider", () => {
  const c = answer("HCMDEMO", "supervisor_covers", "lga"), more = compareRules(P, c.P);
  assert.equal(more.wider, true);
  assert.ok(more.gains.some((g) => g.role === "supervisor" && g.text === "Covers a whole district"));
  assert.ok(compareRules(c.P, P).losses.some((l) => l.group === "places"));
  assert.ok(compareRules(P, answer("HCMDEMO", "access_ends_with_campaign", false).P).gains.some((g) => g.group === "answer"));
  assert.equal(compareRules(P, P).wider, true);
});

test("a line that is written differently, or that would come out differently, is left alone", () => {
  const was = '  run_sql:\n    label: Write and run SQL\n    who: [analyst]\n    only: { analyst: "read only, their own states" }\n';
  assert.equal(P.text.split(was).length, 2, "the policy has this action once, written like this");
  const spaced = parsePolicy(P.text.replace(was, was.replace("[analyst]", "[ analyst ]")));
  assert.throws(() => give("run_sql", "national", spaced), /isn't written the usual way/);
  const inName = parsePolicy(P.text.replace(was, '  run_sql: { label: "SQL for [analyst]", who: [analyst] }\n'));
  assert.throws(() => give("run_sql", "national", inName), /something else than you chose/);
});

test("the preview names each tool a change reaches, and no other tenant", () => {
  const person = (tenant, username, role, area) => ({ tenant, username, name: username, roles: [role], areas: [area], campaigns: ["*"] });
  const people = [person("HCMDEMO", "sup", "supervisor", "S/L/W"), person("HCMDEMO", "nat", "national", "*"), person("HCMOTHER", "sup", "supervisor", "S/L/W")];
  const cols = ["tenantid", "campaign", "state", "lga", "ward", "lga_status", "id"], partner = { HCMDEMO: [], HCMOTHER: [] };
  const on = { people, tables: Object.fromEntries(Object.keys(P.data.tables).map((t) => [t, cols])), partnerA: partner, partnerB: partner };
  // The campaigns of the policy end one day. The preview is about today, so this copy lets them go on.
  const A = parsePolicy(P.text.replace(/last_day: "[\d-]+"/g, 'last_day: "2099-01-01"')), B = answer("HCMDEMO", "supervisor_covers", "lga", A).P, out = effects(A, B, on);
  assert.deepEqual(Object.keys(out).sort(), ["clickhouse", "keycloak", "lenspack", "share", "storage", "superset"]);
  for (const tool of ["clickhouse", "superset", "lenspack", "storage"]) assert.ok(out[tool].length, tool);
  assert.deepEqual(out.keycloak, []);
  for (const [tool, list] of Object.entries(out)) for (const c of list) assert.notEqual(c.tenant, "HCMOTHER", `${tool}: ${c.plain}`);
  for (const list of Object.values(effects(A, A, on))) assert.deepEqual(list, []);
  const hit = peopleHit(A, B, people, compareRules(A, B));
  assert.deepEqual(hit.map((x) => [x.p.tenant, x.p.username]), [["HCMDEMO", "sup"]]);
  assert.ok(hit[0].gains.includes("Covers a whole district"));
});
