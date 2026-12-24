// The Audit page's own rules: what it shows of a line, and what it leaves out.
import { test } from "node:test"; import assert from "node:assert/strict"; import { readFileSync } from "node:fs";
import { detailsOf, queryOf, toolOf, wanted, whatOf } from "../audit/audit.js";
const line = (x = {}) => ({ id: 7, at: "2026-12-24T04:00:00.000Z", person: { id: "HCMDEMO:abc", label: "District manager" }, role: "district", area: { code: "S|D", label: "D" }, action: "report.send", source: "share", app: "v1", outcome: "done", report: { id: "r_1", title: "Weekly" }, detail: {}, plain: "District manager sent \"Weekly\"", ...x });
test("ids of people, filters and unknown fields never reach the page", () => {
  const said = JSON.stringify(detailsOf(line({ detail: { to: ["HCMDEMO:secret-id"], filled: { area: "Hidden place" }, message: "typed text", because: "x", surprise: "new field", format: "pdf" } })));
  for (const no of ["secret-id", "Hidden place", "typed text", "new field"]) assert.ok(!said.includes(no), no);
  assert.ok(said.includes('["Recipients","1"]') && said.includes('["File","PDF"]'));
});
test("a refused address is said in words, with its reason underneath", () => {
  const e = line({ action: "GET /mail/g_x", outcome: "refused", detail: { reason: "Not yours." }, plain: "District manager tried: GET /mail/g_x (refused: Not yours.)" });
  assert.equal(whatOf(e), "tried something that was refused"); assert.ok(JSON.stringify(detailsOf(e)).includes("Not yours."));
});
test("name and reason are not said twice", () => assert.equal(whatOf(line({ outcome: "refused", detail: { reason: "No." }, plain: "District manager tried: sent \"Weekly\" (refused: No.)" })), "tried: sent \"Weekly\""));
test("test programs are hidden until asked for; the engine and schedules are not programs", () => {
  const p = line({ app: "no name, node" }); assert.equal(toolOf(p), "program"); assert.equal(wanted(p, {}), false); assert.equal(wanted(p, { programs: true }), true); assert.equal(wanted(p, { tool: "program" }), true);
  assert.equal(toolOf(line({ app: "no name, node", person: { id: "engine", label: "The event engine" } })), "engine"); assert.equal(toolOf(line({ app: null, action: "schedule.run" })), "schedule"); assert.equal(toolOf(line({ app: null })), "none");
});
test("days are whole days in West Africa", () => { const q = new URLSearchParams(queryOf({ from: "2026-12-24", to: "2026-12-24" }, 9)); assert.equal(q.get("from"), "2026-12-23T23:00:00.000Z"); assert.equal(q.get("to"), "2026-12-24T22:59:59.999Z"); assert.equal(q.get("before"), "9"); });
test("the page puts text in as text only", () => { for (const f of ["audit.js", "audit-tabs.js"]) assert.doesNotMatch(readFileSync(new URL("../audit/" + f, import.meta.url), "utf8"), /innerHTML|insertAdjacentHTML|document\.write/, f); });
test("what is hidden stays hidden, whatever the shared look says", () => assert.match(readFileSync(new URL("../audit/audit.css", import.meta.url), "utf8"), /\[hidden\] \{ display: none !important; \}/));
test("the written files are what the sources and the app's bar give", async () => { const { made } = await import("../audit/build.mjs"); for (const [f, s] of Object.entries(made)) assert.equal(readFileSync(new URL("../audit/" + f, import.meta.url), "utf8"), s, `${f}: run audit/build.mjs`); });
test("no web address or name of this machine is in the page", () => { for (const f of ["audit.html", "audit.css", "audit.js", "audit-tabs.js"]) assert.doesNotMatch(readFileSync(new URL("../audit/" + f, import.meta.url), "utf8"), /https?:\/\/(?!www\.w3\.org)|100\.\d+\.\d+/); });
