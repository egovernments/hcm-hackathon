import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeLens } from "../lens.mjs";
import * as M from "../message.mjs";
import * as P from "../policy.mjs";
import { forFile } from "../engine.mjs";

const cataloguePath = join(mkdtempSync(join(tmpdir(), "share-pf-")), "catalogue.json");
writeFileSync(cataloguePath, JSON.stringify({ measures: ["target", "treated", "records", "target_achievement"].map((key) => ({ key, label: key, partnerSafe: true })), entities: [], reports: [] }));
// Partners' totals at their own address: a count can be missing while the share is there.
function data(answer) {
  const asked = [], reply = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
  const measures = ["target", "treated", "records", "target_achievement"].map((key) => ({ key, label: key, format: key === "target_achievement" ? "percent" : "number", entity: "totals" }));
  return { asked, fetch: async (url, init) => {
    const pack = new URL(url).pathname.split("/")[2]; asked.push(pack); if (pack === "campaign_partner" && answer === 404) return reply({ error: "no such pack" }, 404);
    if (url.includes("/explain")) return reply({ ok: true });
    if (!init?.body) return reply({ pack: pack === "campaign_partner" || /partner/.test(init?.headers?.["x-demo-role"] ?? "") ? "campaign_partner" : "campaign", catalogue: { measures, dimensions: [] } });
    return reply({ results: Object.fromEntries(Object.entries(JSON.parse(init.body).queries).map(([k, q]) => [k, { ok: true, data: { rows: [{ group: q.measure, value: answer[q.measure], values: Object.fromEntries((q.measures ?? []).map((m) => [m, answer[m]])), count: answer.rows ?? 12 }] } }])) });
  } };
}
const parts = (list) => ({ spec: { sections: list.map((measure) => ({ title: "", show: "kpi", query: { kind: "value", measure } })) } });
const facts = (L, list) => M.readFacts(L, parts(list), { partner: true, tenant: "demo" });

test("a partner version asks at the partners' address for national and state only, and never asks elsewhere", async () => {
  const v = { target: 100, treated: 80, records: 90, target_achievement: .8 }, spec = { audience: "partner" };
  for (const [who, want] of [["national", "campaign_partner"], ["state", "campaign_partner"], ["partner", "campaign"], ["district", "campaign"], ["analyst", "campaign"]]) {
    const d = data(v), lens = makeLens({ fetch: d.fetch, cataloguePath }), me = P.person(who); await facts(lens.as(me, { partner: lens.asPartner(me, spec) }), ["treated"]);
    assert.deepEqual([...new Set(d.asked)], [want], who); assert.equal(lens.asPartner(me, { audience: "internal" }), false);
  }
  const d = data(404), lens = makeLens({ fetch: d.fetch, cataloguePath });
  await assert.rejects(lens.as(P.person("state"), { partner: true }).meta(), (e) => e.code === "NO_PARTNER_FIGURES"); assert.deepEqual([...new Set(d.asked)], ["campaign_partner"]);
});
test("kept back is neither 0 nor 'no records', and a missing target is still said", async () => {
  const read = async (v) => { const d = data(v), lens = makeLens({ fetch: d.fetch, cataloguePath }); return facts(lens.as(P.person("national"), { partner: true }), ["target_achievement", "treated", "records"]); };
  const kept = await read({ target: 1000, treated: null, records: null, target_achievement: .8 });
  assert.deepEqual(kept.map((f) => f.shown), ["80.0%", "Not shown to partners", "Not shown to partners"]);
  assert.equal(M.finding({ facts: kept, area: "Tovunambo", campaign: "SMC 2026" }), "80.0% of the target reached in Tovunambo.");
  const all = await read({ target: null, treated: null, records: null, target_achievement: null }), line = M.finding({ facts: all, area: "Tovunambo", campaign: "SMC 2026" });
  assert.match(line, /Not shown to partners/); assert.doesNotMatch(line, /Nothing recorded|No target|No records|\b0\b/);
  const one = M.finding({ facts: all.filter((f) => f.measure === "treated"), area: "Tovunambo", campaign: "SMC 2026" });
  assert.equal(one, "Treated in Tovunambo: Not shown to partners."); assert.equal(line, "Target_achievement in Tovunambo: Not shown to partners.");
  assert.equal((await read({ target: 0, treated: 40, records: 50, target_achievement: null }))[0].shown, "No target set");
  assert.equal((await read({ target: null, treated: null, records: null, target_achievement: null, rows: 0 }))[1].shown, "No records");
});
test("whoever reads as a partner is told 'Not shown to partners' when in doubt, whatever the list is called", async () => {
  const v = { target: 1000, treated: null, records: null, target_achievement: .8 };
  for (const [name, spoil] of Object.entries({ renamed: (j) => { if (j.pack) j.pack = "something_else"; }, "no name": (j) => { delete j.pack; }, "called ours": (j) => { if (j.pack) j.pack = "campaign"; }, "no count": (j) => { for (const r of j.results?.run?.data.rows ?? []) delete r.count; } }))
    for (const [who, partner] of [["partner", false], ["national", true]]) {
      const d = data(v), lens = makeLens({ cataloguePath, fetch: async (u, i) => { const r = await d.fetch(u, i), j = await r.json(); spoil(j); return new Response(JSON.stringify(j), { status: r.status }); } });
      assert.deepEqual((await facts(lens.as(P.person(who), { partner }), ["treated", "records"])).map((f) => f.shown), ["Not shown to partners", "Not shown to partners"], `${who}, ${name}`);
    }
  const nothing = data({ target: null, treated: null, records: null, target_achievement: null, rows: 0 }), own = makeLens({ cataloguePath, fetch: nothing.fetch });
  assert.deepEqual((await M.readFacts(own.as(P.person("state")), parts(["treated", "records"]), { partner: false, tenant: "demo" })).map((f) => f.shown), ["No records", "No records"]);
});
test("a file from a partner version is internal for one of our own people, and a partner's for national, state and partners", () => {
  const s = { spec: { audience: "partner", subtitle: "", sections: [] }, limits: [], forPartner: true };
  for (const [who, want] of [["national", "partner"], ["state", "partner"], ["partner", "partner"], ["district", "internal"], ["supervisor", "internal"], ["analyst", "internal"]]) assert.equal(forFile(s, "*", P.person(who)).audience, want, who);
});
test("a dated report for partners says which days its figures really cover, everywhere", async (t) => {
  const { setup } = await import("./helpers.mjs"), { coverage } = await import("../ranges.mjs"), s = await setup(); t.after(s.stop);
  const periods = [["Cycle 1", "2026-07-02", "2026-07-06"], ["Cycle 2", "2026-07-30", "2026-08-03"], ["Cycle 3", "2026-08-27", "2026-08-31"]].map(([cycle, from, to]) => ({ campaign: "SMC 2026", cycle, from, to }));
  const q = (more = {}) => ({ kind: "value", measure: "tasks", ...more }), time = { from: "2026-08-29T00:00:00.000Z", to: "2026-09-01T00:00:00.000Z" }, cyc = (...v) => [{ dimension: "cycle", op: v.length > 1 ? "in" : "eq", value: v.length > 1 ? v : v[0] }], of = (spec) => coverage(spec, { periods, campaign: "SMC 2026" });
  const whole = of({ range: { from: "2026-08-29", to: "2026-08-31" }, sections: [{ query: q({ time }) }] });
  assert.deepEqual([whole.what, whole.from, whole.to, whole.text, whole.instead], ["campaign", "2026-07-02", "2026-08-31", "whole campaign, 2 July to 31 August 2026", { from: "2026-08-29", to: "2026-08-31" }]);
  assert.equal(of({ filters: cyc("Cycle 3"), sections: [{ query: q() }] }).text, "cycle 3, 27 to 31 August 2026"); assert.equal(of({ sections: [{ query: q({ filters: cyc("Cycle 1", "Cycle 2") }) }] }).text, "cycle 1 and cycle 2, 2 July to 3 August 2026");
  assert.equal(of({ sections: [{ query: q({ filters: cyc("Cycle 1") }) }, { query: q() }] }).what, "campaign"); assert.deepEqual([coverage({ sections: [] }, {}).from, coverage({ sections: [] }, {}).text], [null, "whole campaign"]);
  const spec = { ...s.spec({ sections: [{ title: "Visits in the last 3 days", show: "kpi", query: q({ time }) }] }), title: "Visits these three days", titleForPartners: true, titlesForPartners: ["Visits in the last 3 days"], range: { from: "2026-08-29", to: "2026-08-31" }, audience: "partner" };
  for (const who of ["state", "partner"]) {
    const x = (await s.call(who, "POST", "/scope", { spec })).body; assert.equal(x.covers.what, "campaign", who); assert.deepEqual(x.covers.instead, { from: "2026-08-29", to: "2026-08-31" }); assert.doesNotMatch(JSON.stringify([x.spec.title, x.spec.sections.map((y) => y.title), x.spec.range]), /days|August|2026-08/);
    const r = (await s.call(who, "POST", "/reports", { spec })).body.report;
    for (const channel of ["email", "sms", "whatsapp"]) { const p = (await s.call(who, "POST", "/preview", { reportId: r.id, channel, to: ["me"] })).body.preview; assert.match(p.text, /whole campaign/, `${who} ${channel}`); assert.doesNotMatch(`${p.subject} ${p.text}`, /three days|last 3 days|29 (to|Aug)/, `${who} ${channel}`); }
  }
  const inner = (await s.call("state", "POST", "/scope", { spec: { ...spec, audience: "internal" } })).body; assert.equal(inner.covers, null); assert.equal(inner.spec.title, "Visits these three days");
});
