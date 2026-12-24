// What counts as a draft. Everything that somebody got, can open or will get stays.
import assert from "node:assert/strict"; import { readFileSync } from "node:fs"; import test from "node:test"; import { notADraft, unplanned } from "../server/setup/plans.mjs";
const mine = { id: "r_1", right: "own", access: { level: "private", with: [] }, sent: { people: 0 } }, plan = (x) => [{ reportId: "r_1", active: false, last: null, ...x }];
test("only a report nobody got and nothing sends can be deleted", () => {
  assert.equal(notADraft(mine, []), null); assert.equal(notADraft(mine, plan()), null, "a draft keeps who gets it, switched off"); assert.equal(notADraft(mine, plan({ reportId: "r_2", active: true })), null, "another report's plan");
  assert.match(notADraft(mine, plan({ active: true })), /being sent/); assert.match(notADraft(mine, plan({ last: { at: "2026-12-23" } })), /has been sent/); assert.match(notADraft({ ...mine, sent: { people: 1 } }, []), /has been sent/);
  assert.match(notADraft({ ...mine, access: { level: "shared", with: [{}] } }, []), /is shared/); assert.match(notADraft({ ...mine, right: "view" }, []), /Only the person/); assert.match(notADraft(undefined, []), /Only the person/); });
test("one filled button: what is switched on is marked, not filled like the main action", () => { const css = readFileSync(new URL("../src/setup/setup.css", import.meta.url), "utf8"), rule = /\.dg-btn\[aria-pressed="true"\] \{([^}]*)\}/.exec(css)[1]; assert.ok(!rule.includes("var(--primary)"), rule); });
test("the list names saved reports that no plan stands for, and only those", () => { const r = (id, x) => ({ ...mine, id, title: id, campaign: "c", fromTemplate: "t", updatedAt: "2026-12-24T01", ...x }), ids = new Set(["t"]);
  const all = [r("r_1"), r("r_new", { updatedAt: "2026-12-24T02" }), r("r_planned"), r("r_sent", { sent: { people: 1 } }), r("r_theirs", { right: "view" }), r("r_gone", { fromTemplate: "other" })];
  assert.deepEqual(unplanned(all, plan({ reportId: "r_planned" }), ids).map((x) => x.id), ["r_new", "r_1"]); });
