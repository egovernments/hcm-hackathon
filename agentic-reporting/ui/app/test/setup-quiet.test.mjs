// Setting up without figures uses the same page as everybody else, so its answer needs every field the page counts on. Once two were missing, and the
// access administrator got an empty page. No service needed: node --test test/quiet.test.mjs. In a browser: test/opens.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { catalogue, No } from "../server/setup/dates.mjs";
import { quiet } from "../server/setup/quiet.mjs";

/** The names of the fields that must be there, from the page's own type: those without a question mark, at the first level. */
function fields(type) {
  const s = readFileSync(new URL("../src/setup/net.ts", import.meta.url), "utf8"), from = s.indexOf("{", s.indexOf(`export type ${type} = {`)); let deep = 0, flat = "";
  for (const c of s.slice(from)) { if ("}])>".includes(c)) deep--; if (deep === 1) flat += c; if ("{[(<".includes(c)) deep++; if (!deep) break; }
  return [...flat.matchAll(/(?:^|;)\s*(\w+):/g)].map((m) => m[1]);
}
const r = { id: "admin", label: "Access administrator", campaigns: ["SMC 2026"], sendTo: [{ role: "district", label: "District data officers" }] };
test("every field of the page is in the answer without figures", async () => {
  const f = quiet({ No, catalogue, store: { options: async () => null, list: async () => null } }), a = await f["GET /api/setup"]({}, r, null, new URLSearchParams("type=t_campaign-review")), want = fields("Setup");
  assert.ok(want.length > 20 && want.includes("changedTexts") && !want.includes("quiet"), want.join()); assert.deepEqual(want.filter((k) => a[k] === undefined), []);
  assert.equal(a.editText, false); assert.deepEqual(a.changedTexts, []); for (const g of a.groups) assert.deepEqual(["key", "label", "people", "away"].filter((k) => g[k] === undefined), []);
});
