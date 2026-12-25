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

test("a number can't travel in a field that isn't a text either", () => {
  P.setPartnerSafe({ reports: [{ key: "own", title: "Own", sections: [{ title: "Stock", query: { filters: [{ dimension: "stock_level", op: "eq", value: "3 Health facility" }] } }] }], entities: [], measures: [] }); const W = "MARK 4,812", plain = figure({ report: "own", types: ["SMC"], campaignTypes: ["SMC", "ITN"], overRange: "dates", mayBeEmpty: true });
  const good = { title: "T", audience: "partner", campaign: "SMC 2026", theme: "ministry", orientation: "portrait", range: { from: "2026-07-02", to: "2026-07-04" }, filled: { campaign: "SMC 2026", area: "Zemebodor|Belepim", period: "all" }, filters: [{ dimension: "cycle", op: "in", value: ["Cycle 1", "Cycle 3"] }], sections: [plain] };
  const same = P.wordsForPartners(good); for (const k of ["campaign", "theme", "orientation", "range", "filled", "filters"]) assert.deepEqual(same.spec[k], good[k], k); for (const k of Object.keys(plain)) assert.deepEqual(same.spec.sections[0][k], plain[k], k); assert.equal(same.typed, 0);
  const stock = { ...plain, query: { ...plain.query, filters: [{ dimension: "stock_level", op: "eq", value: "3 Health facility" }] } }; assert.deepEqual(P.wordsForPartners({ ...good, sections: [stock] }).spec.sections[0].query, stock.query, "the catalogue's own value"); assert.equal(P.wordsForPartners({ ...good, filled: { campaign: "SMC 2026", area: null, period: null } }).spec.filled.period, null);
  for (const [k, v] of Object.entries({ campaign: W, theme: W, orientation: W, range: { from: "2026-07-02", to: "2026-07-04", label: W }, filled: { campaign: W, area: W, period: W, more: W }, filters: [{ dimension: "cycle", op: "eq", value: "Cycle 1", label: W }] })) assert.doesNotMatch(JSON.stringify(P.wordsForPartners({ ...good, [k]: v })), /MARK/, k);
  for (const [k, v] of Object.entries({ id: W, report: W, part: W, types: [W], campaignTypes: ["SMC", W], mapMeasure: W, overRange: W, dropZeros: W, mayBeEmpty: W })) { const x = P.wordsForPartners({ ...good, sections: [{ ...plain, [k]: v }] }); assert.equal(x.spec.sections.length, 1, k); assert.doesNotMatch(JSON.stringify(x), /MARK/, k); }
  for (const x of [{ filters: [{ dimension: "lga", op: "in", value: ["Belepim", W] }] }, { sections: [{ ...plain, query: { ...plain.query, filters: [{ dimension: "lga", op: "eq", value: 4812 }] } }] }]) { const got = P.wordsForPartners({ ...good, ...x }); assert.deepEqual([got.spec.sections.length, got.typed], [0, 1], "never the same figures without their limit"); assert.doesNotMatch(JSON.stringify(got), /MARK|4812/); }
});

test("the catalogue's own words stay, also with a number in them, and an author hears what was left out", () => {
  P.setPartnerSafe({ reports: [{ key: "x", title: "X", answers: "Who is 3 to 11 months old?", sections: [{ title: "3 to 11 months", show: "kpi", emptyText: "Under 10 records, or none." }] }], entities: [], measures: [] });
  const spec = { title: "T", audience: "partner", ...OPEN, subtitle: "Who is 3 to 11 months old?", sections: [figure({ emptyText: "Under 10 records, or none.", columnLabels: { a: "Visits", b: "Of 14 planned" } }), words({ title: "3 to 11 months" }), words({ id: "v", text: "7 referred" })] };
  const got = P.wordsForPartners(spec); assert.deepEqual([got.spec.subtitle, got.spec.sections[0].emptyText, got.spec.sections[0].columnLabels, got.spec.sections.map((x) => x.id), got.typed], [spec.subtitle, "Under 10 records, or none.", { a: "Visits" }, ["a", "w"], 2]);
  assert.equal(got.spec.sections[1].title, "3 to 11 months"); assert.throws(() => P.mustBeClear(spec), /typed number/); assert.doesNotThrow(() => P.mustBeClear({ ...spec, sections: spec.sections.slice(1, 2) }));
});

test("the sender's own message: no number for partners, no address for anybody", async (t) => {
  const s = await setup(); t.after(s.stop); const r = await s.make("state", { audience: "partner" }), N = "We reached 4,812 children", mail = { reportId: r.id, channel: "email", format: "pdf", to: ["partner"] }, app = { reportId: r.id, channel: "app", with: [{ role: "partner" }] }, plan = { ...mail, name: "P", when: { type: "daily", time: "07:00" } };
  const no = async (path, b, m = "POST") => { const x = await s.call("state", m, path, b); assert.deepEqual([x.status, x.body.error?.code, x.body.error?.at], [422, "TEXT", "note"], `${path} ${b.channel}`); };
  for (const [path, b] of [["/shares", mail], ["/preview", mail], ["/shares", app], ["/schedules", plan]]) { await no(path, { ...b, note: N, noteForPartners: true }); await no(path, { ...b, note: "See example.com", noteForPartners: false }); }
  assert.equal(s.sent.length, 0);
  const ok = await s.call("state", "POST", "/schedules", { ...plan, note: N, noteForPartners: false }); assert.equal(ok.status, 201, "left out for partners, so it may stay"); await no(`/schedules/${ok.body.schedule.id}`, { noteForPartners: true }, "PATCH");
  assert.equal((await s.call("state", "POST", "/shares", { ...mail, to: ["me"], note: N })).status, 201); assert.match(s.sent.at(-1).text, /4,812/, "colleagues get it");
  assert.equal((await s.call("state", "POST", "/shares", { ...mail, note: "All of cycle 3 is in.", noteForPartners: true })).status, 201); assert.match(s.sent.at(-1).text, /All of cycle 3 is in/);
  const old = await s.call("state", "POST", "/schedules", { ...plan, note: "Fine", noteForPartners: true }); s.app.db.run("UPDATE schedules SET rule = json_set(rule, '$.note', ?) WHERE id = ?", N, old.body.schedule.id); s.sent.length = 0; await s.goto("2026-12-22T06:00:05Z"); await s.goto("2026-12-23T06:00:05Z"); assert.ok(s.sent.length); assert.doesNotMatch(JSON.stringify(s.sent), /4,812/, "a plan from before");
});
test("a number between curly brackets is a typed number too", async () => {
  const { changeText, holdsFigure } = await import("../said.mjs");
  for (const x of ["{{81 left|a}}", "{{81|a}}", "{{s1|n81}}", "See {{81 of 90|value}}"]) assert.ok(holdsFigure(x), x);
  const spec = { title: "T", audience: "internal", sections: [{ id: "a", show: "text", text: "Hello", internalOnly: false }] };
  assert.match(changeText(spec, "a.text", "{{81 left|a}}").why, /Partners read this part/); assert.throws(() => P.mustBeClear({ ...spec, sections: [{ ...spec.sections[0], text: "{{81 left|a}}" }] }), (e) => e.status === 422);
});
test("a campaign name with a typed number isn't in a partner's message either", async (t) => {
  const s = await setup(); t.after(s.stop); const r = await s.make("state", { audience: "partner" }), row = s.app.db.get("SELECT spec FROM versions WHERE item_id = ?", r.id);
  s.app.db.run("UPDATE versions SET spec = ? WHERE item_id = ?", JSON.stringify({ ...JSON.parse(row.spec), campaign: "ZQMARK 4,812" }), r.id);
  for (const channel of ["email", "whatsapp", "sms"]) { const x = await s.call("state", "POST", "/preview", { reportId: r.id, channel, to: ["partner"] }); if (x.status === 200) assert.doesNotMatch(JSON.stringify(x.body), /ZQMARK/, channel); }
  assert.equal(P.campaignNamed({ role: "partner" }, "ZQMARK 4,812"), null); assert.equal(P.campaignNamed({ role: "partner" }, "SMC 2026"), "SMC 2026"); assert.equal(P.campaignNamed({ role: "state" }, "Round 4"), "Round 4"); assert.equal(P.campaignNamed({ role: "state" }, ""), null);
});
test("every field partners get is either checked here or refused before", async (t) => {
  const W = "ZQMARK 4,812", spec = { title: "T", audience: "partner", campaign: "SMC 2026", filters: [], sections: [figure()] }, gone = (x, k) => assert.doesNotMatch(JSON.stringify(P.wordsForPartners(x)), /ZQMARK/, k);
  for (const k of P.PARTNER_FIELDS.report) gone({ ...spec, [k]: k === "filters" ? [{ dimension: "cycle", op: "eq", value: W }] : W }, `report ${k}`);
  for (const k of P.PARTNER_FIELDS.part) if (!["show", "query", "data"].includes(k)) gone({ ...spec, sections: [figure({ [k]: W })] }, `part ${k}`); // these three are refused on saving
  const s = await setup(); t.after(s.stop); const r = await post(s, { ...spec, createdBy: W, createdAt: W }), id = r.body.report.id; await s.call("state", "PUT", `/reports/${id}/access`, { level: "shared", with: [{ role: "partner" }] });
  for (const p of [`/reports/${id}`, `/reports/${id}/versions/1`, `/reports/${id}?scoped=1`]) { const x = await s.call("partner", "GET", p); assert.equal(x.status, 200, p); assert.doesNotMatch(JSON.stringify(x.body), /ZQMARK/, p); }
  for (const x of [{ show: W }, { query: { kind: "value", measure: W } }, { data: { columns: [{ key: "a", label: W }], rows: [[W]] } }]) assert.equal((await post(s, { ...spec, sections: [figure(x)] })).status, 422, Object.keys(x)[0]);
});
