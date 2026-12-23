import test from "node:test";
import assert from "node:assert/strict";
import * as P from "../policy.mjs";
import { setting } from "../rules.mjs";
import { setup } from "./helpers.mjs";

const roles = ["national", "state", "district", "supervisor", "partner", "analyst"];
const table = { // platform/access/README.md
  "report.create": "yyyyyy", "template.create": "yyyyyy", schedule: "yyyyyy", export: "yyyyyy", "share.app": "yyyy-y", "share.email": "yyy--y", "share.everyone": "yyy--y",
  "share.partner": "yy----", "schedule.others": "yyy--y", "template.submit": "yyy--y", "template.approve": "yy----", "metric.propose": "yyyy-y", "metric.approve": "yy----", "audit.all": "y----y",
};
test("what each role can do", () => {
  for (const [what, row] of Object.entries(table)) roles.forEach((r, i) => assert.equal(P.can(P.person(r), what), row[i] === "y", `${r} ${what}`));
});
test("open questions start at the strict answer, except the v1 rule on refusals, referrals and deaths", () => {
  for (const [k, v] of Object.entries({ districtMaySendToPartners: false, partnerSmallestCount: 10, supervisorArea: "ward", whenOwnerLosesAccess: "stop", accessEndsWithCampaign: true })) assert.equal(setting(k), v, k);
  assert.equal(P.person("analyst").area, "Zemebodor"); assert.equal(P.describe(P.person("national")).limits.distributorRows, false);
});
test("area reach: a missing area means no access, and a longer name is not inside a shorter one", () => {
  assert.equal(P.reaches(P.person("supervisor"), "Zemebodor|Belepim|Triavizu|F|C"), true);
  assert.equal(P.reaches(P.person("supervisor"), "Zemebodor|Belepim|Triavizu2"), false);
  assert.equal(P.reaches({ area: null }, "Zemebodor|Belepim"), false);
  assert.equal(P.reaches({}, "Zemebodor"), false);
  assert.equal(P.meet({ area: undefined }, P.person("national")), undefined);
  assert.equal(P.meet(P.person("state"), P.person("supervisor")), "Zemebodor|Belepim|Triavizu");
  assert.equal(P.meet(P.person("district"), P.person("supervisor-2")), undefined);
  assert.notEqual(P.person("partner").area, "*");
  assert.equal(P.outsider("a@example.org").area, P.person("partner").area);
});
test("no role, a made-up role and a mismatched person are refused; roles list needs none", async (t) => {
  const s = await setup(); t.after(s.stop);
  assert.equal((await s.call(null, "GET", "/me")).status, 401);
  for (const r of ["admin", "constructor", "__proto__"]) assert.equal((await s.call(r, "GET", "/me")).status, 401);
  assert.equal((await s.call(["district", "national"], "GET", "/me")).status, 401);
  const roles = await s.call(null, "GET", "/roles");
  assert.equal(roles.status, 200); assert.match(roles.body.simulation, /does not protect/);
  assert.match((await s.call("district", "GET", "/me")).body.simulation, /does not protect/);
});
test("reports are private until shared, and hidden ones look missing", async (t) => {
  const s = await setup(); t.after(s.stop);
  const r = await s.make("district");
  assert.equal(r.access.level, "private");
  for (const who of ["national", "state", "supervisor", "partner", "analyst", ["district", "district-2"]]) assert.equal((await s.call(who, "GET", `/reports/${r.id}`)).status, 404);
  await s.call("district", "PUT", `/reports/${r.id}/access`, { level: "shared", with: [{ person: "supervisor" }, { role: "state", right: "edit" }] });
  assert.equal((await s.call("supervisor", "GET", `/reports/${r.id}`)).body.report.right, "view");
  assert.equal((await s.call(["supervisor", "supervisor-2"], "GET", `/reports/${r.id}`)).status, 404);
  const put = { spec: s.spec({ title: "New" }), baseVersion: 1 };
  assert.equal((await s.call("supervisor", "PUT", `/reports/${r.id}`, put)).status, 403);
  assert.equal((await s.call("state", "PUT", `/reports/${r.id}`, put)).status, 200);
  assert.equal((await s.call("district", "PUT", `/reports/${r.id}`, put)).status, 409, "a second save on an old version");
  assert.equal((await s.call("state", "DELETE", `/reports/${r.id}`)).status, 403);
  assert.equal((await s.call("state", "PUT", `/reports/${r.id}/access`, { level: "everyone" })).status, 403);
  const v = (await s.call("supervisor", "GET", `/reports/${r.id}/versions`)).body.versions; assert.deepEqual(v.map((x) => x.version), [2, 1]);
  assert.equal((await s.call("district", "POST", `/reports/${r.id}/restore`, { version: 1 })).body.report.title, "Daily");
  assert.equal((await s.call("supervisor", "POST", `/reports/${r.id}/copy`, {})).body.report.right, "own");
  await s.call("district", "PUT", `/reports/${r.id}/access`, { level: "private" });
  assert.equal((await s.call("supervisor", "GET", `/reports/${r.id}`)).status, 404);
});
test("sharing limits: district internal, supervisor own LGA in the app, analyst internal, partner none", async (t) => {
  const s = await setup(); t.after(s.stop);
  const app = (who, reportId, w) => s.call(who, "POST", "/shares", { reportId, channel: "app", with: [w] });
  const mail = (who, reportId, to) => s.call(who, "POST", "/shares", { reportId, channel: "email", to: [to] });
  for (const who of ["district", "analyst"]) {
    const p = await s.make(who, { audience: "partner" });
    assert.equal((await app(who, p.id, { role: "partner" })).status, 403); assert.equal((await mail(who, p.id, "partner")).body.error.code, "UNKNOWN_PERSON");
    assert.equal((await mail(who, p.id, "someone@example.com")).status, 403, "an outside address counts as a partner");
    assert.equal((await app(who, p.id, { everyone: true })).status, 403, "everyone includes partners");
  }
  const sup = await s.make("supervisor");
  assert.equal((await app("supervisor", sup.id, { person: "district" })).status, 201);
  for (const person of ["district-2", "state", "nobody-at-all"]) assert.equal((await app("supervisor", sup.id, { person })).body.error.message, `There is nobody called "${person}" you can send to.`);
  for (const w of [{ role: "district" }, { everyone: true }]) assert.equal((await app("supervisor", sup.id, w)).status, 403);
  assert.equal((await mail("supervisor", sup.id, "district")).status, 403);
  const own = await s.make("partner", { audience: "partner" });
  assert.equal((await app("partner", own.id, { person: "state" })).body.error.code, "UNKNOWN_PERSON");
  const st = await s.make("state"), stp = await s.make("state", { audience: "partner" });
  assert.equal((await app("state", st.id, { role: "partner" })).body.error.code, "INTERNAL_ONLY");
  assert.equal((await mail("state", st.id, "partner")).body.error.code, "INTERNAL_ONLY");
  assert.equal((await app("state", stp.id, { role: "partner" })).status, 201);
  assert.equal((await s.call("partner", "GET", `/reports/${stp.id}`)).status, 200);
  assert.equal((await s.call("state", "PUT", `/reports/${stp.id}`, { spec: s.spec(), baseVersion: 1 })).body.error.code, "SHARED_WITH_PARTNERS");
  const d1 = await s.make("district");
  assert.equal((await mail("district", d1.id, "district-2")).body.error.code, "UNKNOWN_PERSON");
});
test("making an everyone-report a partner version needs the right to share with partners", async (t) => {
  const s = await setup(); t.after(s.stop);
  const r = await s.make("district"); await s.call("district", "PUT", `/reports/${r.id}/access`, { level: "everyone" });
  assert.equal((await s.call("partner", "GET", `/reports/${r.id}`)).status, 404);
  assert.equal((await s.call("district", "PUT", `/reports/${r.id}`, { spec: s.spec({ audience: "partner" }), baseVersion: 1 })).status, 403);
});
test("partners: only marked measures, no place below LGA, their area only", async (t) => {
  const s = await setup(); t.after(s.stop);
  const sec = (query) => [{ title: "S", show: "table", query }];
  const save = (o) => s.call("partner", "POST", "/reports", { spec: s.spec({ audience: "partner", ...o }) });
  assert.equal((await save({ audience: "internal" })).body.error.code, "PARTNER_VERSIONS_ONLY");
  for (const q of [{ kind: "value", measure: "duplicates" }, { kind: "value", measure: "refusal_rate" }, { kind: "value", measure: "tasks", measures: ["refusal_rate"] }, { kind: "value", measure: "tasks", compute: { steps: [{ op: "ratio", to: "duplicates" }] } },
    { kind: "breakdown", measure: "tasks", dimension: "ward" }, { kind: "breakdown", measure: "tasks", dimension: "status" }, { kind: "rows", entity: "tasks", columns: ["status"] }, { kind: "value", measure: "tasks", filters: [{ dimension: "locality", op: "eq", value: "x" }] }])
    assert.equal((await save({ sections: sec(q) })).body.error?.code, "NOT_PARTNER_SAFE", JSON.stringify(q));
  const good = await save({ sections: sec({ kind: "breakdown", measure: "tasks", dimension: "project_boundary" }) });
  assert.equal(good.status, 201);
  const scoped = (await s.call("partner", "GET", `/reports/${good.body.report.id}?scoped=1`)).body.scoped;
  assert.ok(scoped.spec.sections[0].query.filters.some((f) => f.value === P.person("partner").area));
  const mixed = await s.make("state", { sections: [...sec({ kind: "value", measure: "tasks" }), { title: "Bad", show: "kpi", query: { kind: "value", measure: "duplicates" } }, { title: "Words", show: "text", text: "Internal remark" }] });
  const copy = (await s.call("state", "POST", `/reports/${mixed.id}/copy`, { audience: "partner" })).body.report;
  assert.equal(copy.spec.sections.length, 1); assert.equal(copy.hidden.length, 2);
});
test("partner versions lose the unsafe columns, not the whole table; parts for another campaign type are dropped", async (t) => {
  const s = await setup(); t.after(s.stop);
  const r = await s.make("state", { sections: [{ title: "T", show: "table", query: { kind: "breakdown", dimension: "project_boundary", measure: "tasks", measures: ["duplicates", "success_rate"] } }, { title: "Nets", show: "kpi", campaignTypes: ["ITN"], query: { kind: "value", measure: "tasks" } }] });
  const copy = (await s.call("state", "POST", `/reports/${r.id}/copy`, { audience: "partner" })).body.report;
  assert.deepEqual(copy.spec.sections[0].query.measures, ["success_rate"]); assert.match(copy.hidden[0], /duplicates/);
  assert.deepEqual((await s.call("state", "GET", `/reports/${r.id}?scoped=1`)).body.scoped.spec.sections.map((x) => x.title), ["T"]);
});
test("partners see refusals, referrals and deaths as totals by area when marked; never side effects or distributors", () => {
  const open = ["refusal_rate", "refused", "referrals", "died"], shut = ["side_effects", "side_effect_rate", "stock_lost_in_transit", "distributors_never_synced"];
  const q = (measure, more) => P.unsafeForPartners({ query: { kind: more ? "breakdown" : "value", measure, ...more } });
  P.setPartnerSafe({ measures: [...open, ...shut, "tasks"].map((key) => ({ key, partnerSafe: true })), entities: [{ fields: ["lga", "product", "ward", "distributor", "team", "status", "symptom"].map((key) => ({ key, partnerSafe: true })) }] });
  for (const m of open) { assert.equal(q(m), null, m); assert.equal(q(m, { dimension: "lga" }), null, m); for (const dimension of ["product", "ward", "distributor", "team", "status"]) assert.ok(q(m, { dimension }), `${m} by ${dimension}`); }
  for (const m of shut) assert.ok(q(m), m);
  assert.equal(q("tasks", { dimension: "product" }), null); assert.ok(q("tasks", { dimension: "distributor" }));
  P.setPartnerSafe({ measures: open.map((key) => ({ key })) }); for (const m of open) assert.ok(q(m), `${m} unmarked`);
});
test("a refusal or death count under 10 is left out of what partners open and get as files", async (t) => {
  const s = await setup({ safe: ["tasks", "died", "refused", "side_effects"] }); t.after(s.stop);
  Object.assign(s.data, { died: { "Zemebodor|Belepim": 3, "Zemebodor|Kelodor": 40 }, refused: { "Zemebodor|Belepim": 30, "Zemebodor|Kelodor": 40 } });
  const r = (await s.call("state", "POST", "/reports", { spec: s.spec({ audience: "partner", sections: [
    { title: "By LGA", show: "table", query: { kind: "breakdown", dimension: "lga", measure: "tasks", measures: ["refused", "died"] } }, { title: "Deaths by LGA", show: "table", query: { kind: "breakdown", dimension: "lga", measure: "died" } }, { title: "Deaths", show: "kpi", query: { kind: "value", measure: "died" } }] }), titlesForPartners: ["By LGA", "Deaths by LGA", "Deaths"] })).body.report;
  await s.call("state", "PUT", `/reports/${r.id}/access`, { level: "shared", with: [{ role: "partner" }] });
  const { spec, notes } = (await s.call("partner", "GET", `/reports/${r.id}?scoped=1`)).body.scoped;
  assert.deepEqual(spec.sections.map((x) => [x.title, x.query.measures ?? []]), [["By LGA", ["refused"]], ["Deaths", []]]); assert.equal(notes.length, 2);
  assert.equal((await s.call("partner", "POST", `/reports/${r.id}/export`, { format: "pdf" })).status, 200); assert.deepEqual(s.calls[0].spec.sections.map((x) => x.title), ["By LGA", "Deaths"]);
  assert.equal((await s.call("state", "POST", "/reports", { spec: s.spec({ audience: "partner", sections: [{ title: "S", show: "kpi", query: { kind: "value", measure: "side_effects" } }] }) })).body.error.code, "NOT_PARTNER_SAFE");
});
test("with nothing marked in the catalogue, nothing is partner-safe", async (t) => {
  const s = await setup({ safe: [] }); t.after(s.stop);
  assert.equal((await s.call("state", "POST", "/reports", { spec: s.spec({ audience: "partner" }) })).body.error.code, "NOT_PARTNER_SAFE");
  P.setPartnerSafe(null);
  assert.ok(P.unsafeForPartners({ query: { kind: "value", measure: "tasks" } }));
});
test("a narrowed report keeps its sections when it is sent back to be exported", async (t) => {
  const s = await setup(); t.after(s.stop);
  for (const who of ["partner", "district", "supervisor"]) {
    const once = (await s.call(who, "POST", "/scope", { spec: s.spec({ audience: "partner" }) })).body;
    assert.equal(once.spec.sections.length, 2, who);
    const twice = (await s.call(who, "POST", "/scope", { spec: once.spec })).body;
    assert.deepEqual(twice.spec.sections, once.spec.sections, who);
  }
});
test("national: no communities, no distributor rows", () => {
  const n = P.person("national"), h = (query) => P.hiddenFrom(n, { query });
  assert.ok(h({ kind: "breakdown", measure: "tasks", dimension: "locality" })); assert.ok(h({ kind: "breakdown", measure: "tasks", dimension: "distributor" }));
  assert.equal(h({ kind: "breakdown", measure: "tasks", dimension: "ward" }), null);
  assert.equal(P.hiddenFrom(P.person("state"), { query: { kind: "breakdown", measure: "tasks", dimension: "locality" } }), null);
});
test("templates: blanks, approval by a manager, never the author or the analyst", async (t) => {
  const s = await setup(); t.after(s.stop);
  const blanks = [{ key: "campaign", required: true }, { key: "area" }, { key: "period" }];
  const made = (await s.call("district", "POST", "/templates", { spec: s.spec({ title: "Check {{area}}", campaign: "" }), blanks })).body.template;
  assert.equal(made.status, "draft");
  assert.equal((await s.call("state", "GET", `/templates/${made.id}`)).status, 404);
  assert.equal((await s.call("district", "POST", `/templates/${made.id}/decision`, { decision: "approve" })).status, 403);
  await s.call("district", "POST", `/templates/${made.id}/submit`, {});
  assert.equal((await s.call("analyst", "POST", `/templates/${made.id}/decision`, { decision: "approve" })).status, 403);
  assert.equal((await s.call("state", "POST", `/templates/${made.id}/decision`, { decision: "approve" })).body.template.status, "official");
  assert.equal((await s.call("supervisor", "GET", `/templates/${made.id}`)).status, 200);
  const use = (who, values, save) => s.call(who, "POST", `/templates/${made.id}/use`, { values, save });
  assert.equal((await use("district", {}, false)).body.missing.length, 1); assert.equal((await use("district", {}, true)).status, 422);
  assert.equal((await use("district", { campaign: "SMC 2026", area: "Zemebodor|Kelodor" })).status, 403);
  const done = (await use("district", { campaign: "SMC 2026", area: "Zemebodor|Belepim", period: "last_7_days" }, true)).body.report;
  assert.equal(done.title, "Check Belepim"); assert.deepEqual(done.spec.sections[0].query.time, { last: "7d" });
  assert.deepEqual(done.spec.sections[0].query.filters.map((f) => f.value), ["SMC 2026", "Zemebodor", "Belepim"]);
  const edit = await s.call("district", "PUT", `/templates/${made.id}`, { spec: s.spec({ title: "Changed" }), baseVersion: 1 });
  assert.equal(edit.body.template.status, "draft");
  const seen = (await s.call("supervisor", "GET", `/templates/${made.id}`)).body.template; assert.equal(seen.title, "Check {{area}}"); assert.equal(seen.status, "official");
  assert.deepEqual((await s.call("supervisor", "GET", `/templates/${made.id}/versions`)).body.versions.map((v) => v.version), [1]);
  const own = (await s.call("supervisor", "POST", "/templates", { spec: s.spec() })).body.template;
  assert.equal((await s.call("supervisor", "POST", `/templates/${own.id}/submit`, {})).status, 403);
});
test("metrics are proposals: readable formulas only, decided by a manager, never calculated", async (t) => {
  const s = await setup(); t.after(s.stop);
  const propose = (formula) => s.call("district", "POST", "/metrics", { name: "N", meaning: "M", formula });
  for (const f of ["select 1", "tasks; drop table x", "tasks +", "(tasks", "tasks tasks", "process.exit(1)", "1 + 1", "tasks / nothing", "", "constructor", "tasks)"]) assert.equal((await propose(f)).status, 422, f);
  const m = (await propose("(tasks - refusal_rate) / tasks * 100")).body.metric;
  assert.equal(m.computed, false); assert.equal(m.state, "proposed");
  assert.equal((await s.call("analyst", "POST", `/metrics/${m.id}/decision`, { decision: "approve" })).status, 403);
  assert.equal((await s.call("state", "POST", `/metrics/${m.id}/decision`, { decision: "approve" })).body.metric.state, "approved");
  assert.equal((await s.call("partner", "POST", "/metrics", { name: "N", meaning: "M", formula: "tasks" })).status, 403);
  const own = (await s.call("state", "POST", "/metrics", { name: "N", meaning: "M", formula: "tasks" })).body.metric;
  assert.equal((await s.call("state", "POST", `/metrics/${own.id}/decision`, { decision: "approve" })).status, 403);
});
test("audit: refusals and exports recorded, append-only, each role sees its share", async (t) => {
  const s = await setup(); t.after(s.stop);
  const r = await s.make("district"); await s.make("national");
  await s.call("partner", "GET", `/reports/${r.id}`);
  const file = await s.call("district", "POST", `/reports/${r.id}/export`, { format: "pdf" });
  assert.equal(file.status, 200); assert.match(file.headers.get("content-disposition"), /Daily\.pdf/);
  const read = async (who, q = "") => (await s.call(who, "GET", `/audit${q}`)).body.entries;
  assert.ok((await read("analyst", "?outcome=refused")).some((e) => e.role === "partner" && e.report.id === r.id));
  assert.equal((await read("analyst", "?action=report.export"))[0].detail.format, "pdf");
  assert.ok((await read("district")).every((e) => e.person.id === "district" || e.report?.id === r.id));
  assert.ok((await read("state")).some((e) => e.person.id === "district")); assert.ok(!(await read("state")).some((e) => e.person.id === "national"));
  assert.equal((await read("supervisor")).length, 0);
  for (const sql of ["UPDATE audit SET person = 'x'", "DELETE FROM audit", "INSERT OR REPLACE INTO audit (id, at, person, role, action, outcome) VALUES (1,'x','x','x','x','x')"]) assert.throws(() => s.app.db.raw.exec(sql), /append-only/);
});
test("web safety: JSON only, known origins only, bad input is a plain answer", async (t) => {
  const s = await setup(); t.after(s.stop);
  const base = `http://127.0.0.1:${s.app.server.address().port}`;
  assert.equal((await fetch(`${base}/reports`, { method: "POST", headers: { "x-demo-role": "district", "content-type": "text/plain" }, body: "{}" })).status, 415);
  assert.equal((await fetch(`${base}/roles`, { headers: { origin: "http://evil.example" } })).headers.get("access-control-allow-origin"), null);
  assert.equal((await fetch(`${base}/roles`, { headers: { origin: "http://127.0.0.1:8512" } })).headers.get("access-control-allow-origin"), "http://127.0.0.1:8512");
  assert.equal((await s.call("district", "POST", "/reports", {})).status, 422);
  assert.equal((await s.call("district", "POST", "/reports", { spec: { title: "x", sections: [{ show: "html" }] } })).status, 422);
  assert.equal((await s.call("district", "GET", "/nothing")).status, 404);
});
test("national maps: one pin per facility, ward, LGA or state; never homes, communities or distributors", () => {
  const hidden = (q, who = "national") => P.hiddenFrom(P.person(who), { show: "map", mapMeasure: "tasks", query: { kind: "points", limit: 5000, ...q } });
  for (const place of ["facility", "ward", "lga", "state"]) {
    assert.equal(hidden({ entity: "facility_cycles", color: place }), null, `coloured by ${place}`);
    assert.equal(hidden({ entity: "facility_cycles", color: "performance_status", size: "facility_treated", label: place }), null, `named by ${place}`);
    for (const entity of ["tasks", "addresses", "households", undefined, "something_new"]) assert.ok(hidden({ entity, color: place }), `${entity} by ${place}`);
  }
  for (const q of [{ color: "community" }, { color: "locality" }, { color: "ward", label: "community" }, { color: "community", label: "ward" }, { color: "distributor" }, { color: "performance_status" }, {}, { color: "ward", filters: [{ dimension: "community", op: "eq", value: "x" }] }])
    assert.ok(hidden({ entity: "facility_cycles", ...q }), JSON.stringify(q));
  assert.ok(hidden({ entity: "facility_cycles", color: "lga" }, "partner"), "partners still get no maps");
});
test("a national map reaches the file; a map of homes does not, and no filter is named twice", async (t) => {
  const s = await setup(); t.after(s.stop);
  const map = (entity) => ({ title: entity, show: "map", mapMeasure: "tasks", query: { kind: "points", entity, color: "ward", limit: 5000 } });
  const spec = s.spec({ filters: [{ value: "SMC 2026", op: "eq", dimension: "campaign" }], sections: [map("facility_cycles"), map("tasks")] });
  assert.equal((await s.call("national", "POST", "/export", { spec, format: "pdf" })).status, 200);
  const got = s.calls[0].spec;
  assert.deepEqual(got.sections.map((x) => [x.title, x.mapMeasure]), [["facility_cycles", "tasks"]]);
  assert.equal(got.filters.length, 1); assert.equal(got.sections[0].query.filters.length, 1);
  await s.call("district", "POST", "/export", { spec: s.spec({ filters: [...spec.filters, { dimension: "lga", op: "eq", value: "Belepim" }] }), format: "pdf" });
  assert.deepEqual(s.calls[1].spec.filters.map((f) => f.dimension).sort(), ["campaign", "lga", "state"]);
});

test("audit says which program asked, and the name gives no rights", async (t) => {
  const s = await setup(); t.after(s.stop); const spec = { title: "Where from", audience: "internal", campaign: "SMC 2026", sections: [{ title: "Note", text: "Words", show: "text" }] };
  const url = `http://127.0.0.1:${s.app.server.address().port}`, h = { "content-type": "application/json", "x-demo-role": "state", "x-demo-person": "state" };
  const made = async (path, headers, body) => { const r = await fetch(url + path, { method: "POST", headers: { ...h, ...headers }, body: JSON.stringify(body) }); assert.ok(r.status < 300, await r.clone().text()); return Object.values(await r.json()).find((x) => x?.id).id; };
  const from = async (id) => (await s.call("analyst", "GET", `/audit?reportId=${id}`)).body.entries.map((e) => e.app);
  const [a, b, c] = await Promise.all([made("/templates", { "x-app": "console" }, { spec, requiresApproval: false }), made("/reports", { "x-app": "chat <b>" }, { spec }), made("/reports", { "user-agent": "Tool/1.0 (x)" }, { spec })]);
  assert.deepEqual([await from(a), await from(b), await from(c)], [["console"], ["chatb"], ["no name, Tool"]]);
  assert.equal((await fetch(`${url}/reports/${b}`, { headers: { "x-app": "share", "x-demo-role": "partner", "x-demo-person": "partner" } })).status, 404);
});

test("places without records: the reasons are asked for as the report page does, and a refusal of that list costs nothing else", async () => {
  const { readCampaign } = await import("../reading.mjs"), { makeFacts } = await import("../../../ui/app/src/read/facts.mjs"), asked = [];
  const ask = (refuse) => async (q) => { asked.push(q); const ok = (data) => ({ ok: true, data }), at = { state: "S", lga: "L", ward: "W", facility: "F" }, silent = (place_state, moved) => ({ facility: "F", place_state, place_start_date: "2026-08-27", place_start_moved_to: moved, place_logins_known: "Yes" });
    return Object.fromEntries(Object.entries(q).map(([k, x]) => [k, k === "quiet" ? refuse ? { ok: false, code: "NOT_PERMITTED", error: "no" } : ok({ records: [...Array.from({ length: 6 }, () => silent("No sign-in", null)), silent("Postponed", "2026-09-05"), silent("Postponed", "2026-09-05")] })
      : k === "where" ? ok({ records: [at] }) : x.entity === "issues" ? ok({ records: [{ ...at, cycle: "Cycle 3", issue_theme: "Not reported", issue_place: "F", issue_finding: "", issue_finding_own: "", issue_next_step: "" }] })
      : k === "days" ? ok({ rows: [{ group: "2026-08-31", value: 1 }] }) : ok({ rows: [{ group: "F", value: 0, values: Object.fromEntries((x.measures ?? []).map((m) => [m, 0])) }] })])); };
  const said = async (refuse) => { const d = await readCampaign(ask(refuse), { id: "X", type: "SMC" }), F = makeFacts({ ...d, issues: d.notes.issue_finding_own }); return F.found(F.get("S/L/W/F"))[0].text; };
  assert.match(await said(false), /^Nothing arrived in cycle 3\. 6 communities: nobody here has signed in yet, as far as we can tell\. 2 communities postponed: the start was moved to 5 September 2026\.$/);
  assert.match(await said(true), /^Nothing arrived in cycle 3\. This does not mean zero\.$/);
  assert.ok(!JSON.stringify(asked).includes("login\""), "no login dates"); assert.ok(!asked[0].quiet.columns.includes("locality"), "no community names");
});

test("an alert keeps a place without records apart, whether its coverage comes as 0 or empty; no target is neither", async (t) => {
  const { makeLens } = await import("../lens.mjs"), s = await setup(); t.after(s.stop);
  for (const none of [0, null]) {
    const rows = { Low: [0.4, 100, 80], Silent: [none, 550, null], Untargeted: [null, null, 60] };
    const f = async (u, init) => { if (init?.method !== "POST") return new Response(JSON.stringify(new URL(u).pathname.endsWith("/explain") ? { ok: true } : { boards: [], catalogue: { measures: ["target_achievement", "target", "records", "tasks"].map((key) => ({ key, label: key, entity: "performance", format: key === "target_achievement" ? "percent" : "number" })), dimensions: ["state", "lga", "ward", "facility", "campaign"].map((key) => ({ key })) } }));
      const q = JSON.parse(init.body).queries; return new Response(JSON.stringify({ results: Object.fromEntries(Object.entries(q).map(([k, x]) => [k, { ok: true, data: { rows: Object.entries(rows).map(([group, [c, target, records]]) => ({ group, value: x.measure === "target" ? target : c, values: { records }, count: 40 })) } }])) })); };
    const L = makeLens({ fetch: f, cataloguePath: "/none" }).as(P.person("national")), c = { measure: "target_achievement", per: "facility", op: "below", value: 0.7 }, a = { reach: "*", campaign: "SMC 2026" };
    assert.deepEqual([(await L.check(c, a)).map((x) => x.key), (await L.silent(c, { ...a, target: "target" })).map((x) => x.key)], [["Low"], ["Silent"]], String(none));
  }
});

test("the second figure follows the main one in email and SMS; in an SMS the trend goes first, never the explanation", async () => {
  const { sms, email } = await import("../message.mjs"), started = { email: "93% where the campaign has started. Left out: 2 communities postponed, 6 not started.", sms: "93% where the campaign has started." }, trend = "It reached 93% in cycle 1; no records in cycle 3.";
  const m = { started, finding: `F reached 62% of its target. ${started.email} ${trend}`, look: "Look first at G: 40% of its target. More.", dataUpTo: "2026-08-31T15:00" }, long = `http://x/${"p".repeat(90)}`;
  const roomy = sms({ ...m, link: "http://x/r" }).text; assert.match(roomy, /^F reached 62% of its target\. 93% where the campaign has started\. Look first at G/); assert.ok(!roomy.includes("Left out"));
  const tight = sms({ ...m, link: long }); assert.match(tight.text, /target\. 93% where the campaign has started\./); assert.ok(tight.size.parts <= 2);
  const one = sms({ ...m, look: "", link: `http://x/${"p".repeat(45)}` }); assert.equal(one.size.parts, 1); assert.ok(one.text.includes(started.sms) && !one.text.includes("cycle 1"));
  assert.match(sms({ ...m, early: "Not all data is in: nothing yet for 4 August 2026.", link: long }).text, /^Not all data is in[^.]*\. F reached 62% of its target\. 93% where the campaign has started\./);
  const e = email({ ...m, report: { title: "T", audience: "internal" }, reader: { role: "national", label: "N" }, sender: { label: "N" }, area: "F", campaign: "X", attachment: { ok: false, why: "" }, notes: [], link: "http://x/r", why: "" });
  assert.equal(e.subject, "T: F reached 62% of its target, whole campaign"); assert.ok(e.text.includes(m.finding));
});
