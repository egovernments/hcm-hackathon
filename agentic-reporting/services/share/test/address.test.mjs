// No text of a report sends people to an address nobody checked, whichever page or tool saves it.
import test from "node:test";
import assert from "node:assert/strict";
import { holdsLink } from "../said.mjs";
import { setup } from "./helpers.mjs";

const part = { id: "a", title: "Visits", show: "kpi", query: { kind: "value", measure: "tasks" } }, words = { id: "w", title: "To know", show: "text", text: "Teams start early." };
const spec = (o = {}) => ({ title: "Daily", campaign: "SMC 2026", audience: "internal", filters: [], sections: [part, words], ...o });
test("addresses are found, also split by a character nobody sees or in wide letters; ordinary sentences are not", () => {
  for (const t of ["See www.example.org", "https://example.org/x", "javascript:alert(1)", "data:text/html,<b>x", "a.b@example.org", "go to example.com now", "www\u200b.example.org", "exam\u00adple.com", "ｗｗｗ.example.org"]) assert.ok(holdsLink(t), t);
  for (const t of ["Visit each ward. Then call.", "81.2% by 17:00", "Teams 1, 2 and 3", "Look at Belozu first.In the evening, call", "e.g. a new round", "Look at the data: it is late", "Data: the whole campaign", "", null]) assert.ok(!holdsLink(t), String(t));
});
test("refused in every text of a report and of a template, when made and when changed", async (t) => {
  const s = await setup(); t.after(s.stop); const url = "see www.example.org", at = (f) => ({ title: { title: url }, subtitle: { subtitle: url }, "a.title": { sections: [{ ...part, title: url }, words] }, "a.note": { sections: [{ ...part, note: url }, words] }, "a.emptyText": { sections: [{ ...part, emptyText: url }, words] }, "a.columnLabels.x": { sections: [{ ...part, columnLabels: { x: url } }, words] }, "w.text": { sections: [part, { ...words, text: url }] } })[f];
  const r = (await s.call("state", "POST", "/reports", { spec: spec() })).body.report;
  for (const f of ["title", "subtitle", "a.title", "a.note", "a.emptyText", "a.columnLabels.x", "w.text"]) for (const [m, p, b] of [["POST", "/reports", {}], ["POST", "/templates", {}], ["PUT", `/reports/${r.id}`, { baseVersion: 1 }]]) {
    const x = await s.call("state", m, p, { spec: spec(at(f)), ...b }); assert.deepEqual([x.status, x.body.error?.code], [422, "TEXT"], `${m} ${p} ${f}`); assert.match(x.body.error.message, /web or mail address/);
  }
  assert.equal((await s.call("state", "GET", `/reports/${r.id}`)).body.report.version, 1);
});
test("what was there before stays: such a report can still be changed elsewhere and copied", async (t) => {
  const s = await setup(); t.after(s.stop); const r = (await s.call("state", "POST", "/reports", { spec: spec() })).body.report, row = s.app.db.get("SELECT spec FROM versions WHERE item_id = ?", r.id), old = JSON.parse(row.spec); old.sections[0].note = "see www.example.org";
  s.app.db.run("UPDATE versions SET spec = ? WHERE item_id = ?", JSON.stringify(old), r.id); assert.equal((await s.call("state", "PUT", `/reports/${r.id}`, { spec: { ...old, subtitle: "Another line" }, baseVersion: 1 })).status, 200); assert.equal((await s.call("state", "POST", `/reports/${r.id}/copy`, {})).status, 201);
});
