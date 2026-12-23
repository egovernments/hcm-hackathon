// A number somebody types can be a count that is hidden from partners, and nobody can check it: it isn't saved where partners read, and never shown to them.
import test from "node:test";
import assert from "node:assert/strict";
import * as P from "../policy.mjs";
import { setup } from "./helpers.mjs";

const OPEN = { internalOnly: false }, figure = (more) => ({ id: "a", title: "Visits", show: "kpi", query: { kind: "value", measure: "tasks" }, ...OPEN, ...more }), words = (more) => ({ id: "w", title: "To know", show: "text", text: "Teams start early.", ...OPEN, ...more });
const post = (s, spec, who = "state") => s.call(who, "POST", "/reports", { spec: { title: "For partners", campaign: "SMC 2026", audience: "partner", filters: [], ...OPEN, ...spec } });

test("a typed figure isn't saved in a text partners read; dates and cycle numbers are", async (t) => {
  const s = await setup(); t.after(s.stop);
  for (const [at, spec] of [["subtitle", { subtitle: "4 deaths in Belozu", sections: [figure()] }], ["a.note", { sections: [figure({ note: "Belozu reached 81%" })] }], ["a.emptyText", { sections: [figure({ emptyText: "Only 3 here" })] }],
    ["w.text", { sections: [figure(), words({ text: "In all, 7 children were referred." })] }], ["w.title", { sections: [figure(), words({ title: "7 referred" })] }]]) {
    const r = await post(s, spec); assert.deepEqual([r.status, r.body.error?.code, r.body.error?.at ?? r.body.error?.details?.at ?? at], [422, "TEXT", at]); assert.match(r.body.error.message, /can't hold a typed number/); assert.doesNotMatch(r.body.error.message, /81|Belozu|referred/);
  }
  const r = await post(s, { subtitle: "3 to 5 July 2026", sections: [figure({ note: "Cycle 3 was short." }), words()] }); assert.equal(r.status, 201);
  const id = r.body.report.id, spec = r.body.report.spec, save = (x, baseVersion = 1) => s.call("state", "PUT", `/reports/${id}`, { spec: x, baseVersion });
  assert.equal((await save({ ...spec, subtitle: "4 deaths" })).status, 422); assert.equal((await save({ ...spec, title: "Another" })).status, 200);
  assert.equal((await s.call("state", "POST", "/reports", { spec: { title: "Ours", campaign: "SMC 2026", audience: "internal", filters: [], sections: [{ ...figure(), internalOnly: undefined, note: "Belozu reached 81%" }] } })).status, 201, "in a report of our own nobody is stopped");
});

test("what was saved before is left out of what partners get, and an internal report can't be turned into a partner one with it", async (t) => {
  const files = [], s = await setup({ render: async (x) => { files.push(x.spec); return { bytes: Buffer.from("x"), type: "application/pdf" }; } }); t.after(s.stop); const r = (await post(s, { subtitle: "Fine", sections: [figure({ note: "Fine too" }), words()] })).body.report;
  const row = s.app.db.get("SELECT spec FROM versions WHERE item_id = ?", r.id), old = JSON.parse(row.spec); old.subtitle = "MARK 4 deaths"; old.sections[0].note = "MARK 81%"; old.sections[0].emptyText = "MARK 3"; old.sections[1].text = "MARK 7 referred"; old.sections[1].title = "MARK 7";
  s.app.db.run("UPDATE versions SET spec = ? WHERE item_id = ?", JSON.stringify(old), r.id); assert.equal((await s.call("state", "PUT", `/reports/${r.id}/access`, { level: "shared", with: [{ person: "partner" }] })).status < 300, true);
  for (const p of [`/reports/${r.id}`, `/reports/${r.id}?scoped=1`, "/reports", `/reports/${r.id}/versions/1`]) { const x = await s.call("partner", "GET", p); assert.ok([200, 403, 404].includes(x.status), p); assert.doesNotMatch(JSON.stringify(x.body), /MARK/, p); }
  assert.equal((await s.call("partner", "GET", `/reports/${r.id}`)).status, 200);
  assert.equal((await s.call("partner", "POST", `/reports/${r.id}/export`, { format: "pdf" })).status, 200); assert.equal(files.length, 1); assert.doesNotMatch(JSON.stringify(files), /MARK/, "nor in a file");
  assert.equal((await s.call("state", "PUT", `/reports/${r.id}`, { spec: { ...old, theme: undefined }, baseVersion: 1 })).status, 200, "its author can still save what was there");
  const mine = (await s.call("state", "POST", "/reports", { spec: { title: "Mine", campaign: "SMC 2026", audience: "internal", filters: [], sections: [figure()] } })).body.report; mine.spec.sections[0].note = "MARK 81%";
  s.app.db.run("UPDATE versions SET spec = ? WHERE item_id = ?", JSON.stringify(mine.spec), mine.id);
  assert.equal((await s.call("state", "PUT", `/reports/${mine.id}`, { spec: { ...mine.spec, audience: "partner" }, baseVersion: 1 })).status, 422);
});

test("the catalogue's own words stay, also with a number in them, and an author hears what was left out", () => {
  P.setPartnerSafe({ reports: [{ key: "x", title: "X", answers: "Who is 3 to 11 months old?", sections: [{ title: "3 to 11 months", show: "kpi", emptyText: "Under 10 records, or none." }] }], entities: [], measures: [] });
  const spec = { title: "T", audience: "partner", ...OPEN, subtitle: "Who is 3 to 11 months old?", sections: [figure({ emptyText: "Under 10 records, or none.", columnLabels: { a: "Visits", b: "Of 14 planned" } }), words({ title: "3 to 11 months" }), words({ id: "v", text: "7 referred" })] };
  const got = P.wordsForPartners(spec); assert.deepEqual([got.spec.subtitle, got.spec.sections[0].emptyText, got.spec.sections[0].columnLabels, got.spec.sections.map((x) => x.id), got.typed], [spec.subtitle, "Under 10 records, or none.", { a: "Visits" }, ["a", "w"], 2]);
  assert.equal(got.spec.sections[1].title, "3 to 11 months"); assert.throws(() => P.mustBeClear(spec), /typed number/); assert.doesNotThrow(() => P.mustBeClear({ ...spec, sections: spec.sections.slice(1, 2) }));
});
