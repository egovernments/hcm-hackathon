// "Show the Rows Behind This", against the running app: the rows give the figure they stand behind, nobody gets past their own area, partners and the access
// administrator get nothing, and there is never anything smaller than a health facility and a day. Writes nothing.
//   node test/rows.mjs [address]     as for the other tests, see who.mjs
import assert from "node:assert/strict";
import { B, at, ok } from "./who.mjs";
import { below, retitle } from "../places.mjs";
import { basis, grouped } from "../rows.mjs";

assert.equal(retitle("Results by district", "lga", "ward"), "Results by ward"); assert.equal(retitle("Performance by LGA", "lga", "ward"), "Performance by ward"); assert.equal(retitle("Wards with the most", "ward", "facility"), "Facilities with the most"); assert.equal(retitle("Drop-off", "lga", "ward"), "Drop-off, by ward");
const one = { filters: [{ dimension: "campaign", op: "eq", value: "SMC 2026" }, { dimension: "lga", op: "eq", value: "Belepim" }] }, part = (query, title = "Results by district") => ({ id: "p", title, query }), table = part({ kind: "breakdown", dimension: "lga", measure: "target_achievement", limit: 100 });
assert.deepEqual(below(table, { ...one, sections: [table] }).map((s) => [s.title, s.query.dimension]), [["Results by ward", "ward"], ["Results by facility", "facility"]]); assert.deepEqual(below(table, { filters: one.filters.slice(0, 1), sections: [table] }), []);
const wards = part({ ...table.query, dimension: "ward" }); assert.deepEqual(below(table, { ...one, sections: [table, wards] }).map((s) => s.query.dimension), ["facility"]);
const me = { area: { code: "Zemebodor|Belepim" } }, spec = (...more) => ({ filters: [...one.filters, ...more] });
assert.deepEqual(basis(table, spec(), me), { campaign: "SMC 2026", filters: [] }); assert.equal(basis(part({ kind: "value", measure: "treated" }), spec(), me), null, "another measure");
for (const f of [{ dimension: "day_status", op: "eq", value: "Low" }, { dimension: "distributor", op: "eq", value: "CDD-0412" }, { dimension: "ward", op: "neq", value: "Belozu" }]) assert.equal(basis(table, spec(f), me), null, f.dimension);
assert.equal(basis(part({ kind: "rows", entity: "children" }), spec(), me), null); assert.equal(basis(part({ ...table.query, time: { last: "7d" } }), spec(), me), null);
assert.deepEqual(grouped({ kind: "value", measure: "target" }, { ok: false, code: "DOWN" }), { ok: false, kind: "down" }); assert.equal(grouped({}, undefined).ok, false);

const n = (s) => Number(s.replace(/,/g, "")), KEYS = new Set(["name", "day", "target", "done", "records", "share", "short", "none"]); let seen = 0, facilities = 0;
const setup = async (who, type, campaign) => { const s = await ok(B, who, `/api/setup?type=${type}${campaign ? `&campaign=${campaign}` : ""}`); return s; };
const nets = (await ok(B, "national", "/api/types")).nets;
for (const [who, type, campaign] of [["national", "t_campaign-review"], ["national", "t_daily-progress"], ["state", "t_campaign-review"], ["district", "t_campaign-review"], ["supervisor", "t_daily-progress"], ...(nets ? [["national", "t_campaign-review", nets]] : [])]) {
  const s = await setup(who, type, campaign), rounds = s.rounds.at(-1);
  for (const dates of [null, { from: s.lastDay, to: s.lastDay }, ...(rounds ? [{ from: rounds.from, to: s.lastDay }] : [])]) {
    const e = await ok(B, who, "/api/explain", { spec: s.spec, dates }), l = e.parts.filter((p) => p.rows && p.kind === "Figure"), step = (id, view, place = e.at) => at(B, who, "/api/rows", { spec: s.spec, dates, part: id, step: { view, at: place } });
    if (!dates) assert.ok(l.length, `${who} ${type}: no figure has rows`);
    for (const p of l) for (const view of ["places", "days", "rows"]) {
      const r = await step(p.id, view); assert.equal(r.status, 200, `${who} ${p.title} ${view}: ${JSON.stringify(r.j).slice(0, 200)}`); const d = r.j, m = p.calculation && /^([\d,]+) ÷ ([\d,]+) =/.exec(p.calculation.numbers);
      assert.ok(d.adds, `${who} ${p.title} ${view} does not add up`); if (m) { seen++; assert.equal(Math.round(d.figure.done), n(m[1])); assert.equal(Math.round(d.figure.target), n(m[2])); }
      assert.ok(["state", "lga", "ward", "facility", "day", "facility day"].includes(d.kind), d.kind); for (const x of d.list) for (const k of Object.keys(x)) assert.ok(KEYS.has(k), k);
      assert.deepEqual(d.at.slice(0, e.at.length), e.at); if (view === "rows") facilities = Math.max(facilities, new Set(d.list.map((x) => x.name)).size); assert.ok(d.list.every((x) => !x.day || (x.day >= d.from && x.day <= d.upTo)), `${view}: days outside ${d.from} to ${d.upTo}`);
      if (dates && !p.filters.some((f) => f.startsWith("Cycle is")) /* a target for the whole cycle stays that */) assert.deepEqual([d.from, d.upTo], [dates.from, dates.to], `${p.title} ${view}: other days than asked`);
    }
  }
}
assert.ok(seen >= 12, `only ${seen} figures compared`);

const s = await setup("district", "t_campaign-review"), e = await ok(B, "district", "/api/explain", { spec: s.spec, dates: null }), fig = e.parts.find((p) => p.rows), ask = (who, step, more = {}) => at(B, who, "/api/rows", { spec: s.spec, dates: null, part: fig.id, step, ...more });
assert.ok(e.parts.some((p) => p.title === "Results by ward" && p.calculation), "the ward table is explained as printed");
for (const place of [[], ["Zemebodor"], ["Zemebodor", "Dovavimi"], ["Zemebodor", "Dovavimi", "Belozu"], "Zemebodor", null]) assert.equal((await ask("district", { view: "rows", at: place })).status, 403, JSON.stringify(place));
assert.equal((await ask("district", { view: "children", at: e.at })).status, 400); assert.equal((await ask("district", { view: "rows", at: [...e.at, "x", "y", "z"] })).status, 400); assert.ok((await ask("district", { view: "rows", at: [...e.at, "No such ward"] })).status >= 400);
// A report changed in the browser to name another district: the data service still answers as this person.
const other = JSON.parse(JSON.stringify(s.spec).replaceAll("Belepim", "Dovavimi")), r = await ask("district", { view: "places", at: e.at }, { spec: other }); assert.ok(r.status >= 400 || !JSON.stringify(r.j.list).includes("6835"), "another district through a changed report");
const slim = JSON.parse(JSON.stringify(s.spec)); for (const q of [slim, ...slim.sections.map((x) => x.query ?? {})]) if (q.filters) q.filters = q.filters.filter((f) => f.dimension === "campaign"); const w = await ask("district", { view: "places", at: e.at }, { spec: slim }); assert.equal(w.status, 200); assert.equal(w.j.name, "Belepim");
assert.equal((await ask("district", { view: "rows", at: e.at }, { spec: { ...s.spec, audience: "partner" } })).status, 403); assert.equal((await ask("district", { view: "rows", at: e.at }, { part: "none" })).status, 422);
const ps = await setup("partner", "t_partner-summary"), pe = await ok(B, "partner", "/api/explain", { spec: ps.spec, dates: null }); assert.equal(pe.at, null); assert.ok(pe.parts.every((p) => !p.rows)); assert.equal((await at(B, "partner", "/api/rows", { spec: s.spec, dates: null, part: fig.id, step: { view: "places", at: [] } })).status, 403);
assert.equal((await ask("admin", { view: "places", at: [] })).status, 403, "the access administrator sees no figures"); assert.equal((await ask(null, { view: "places", at: [] })).status, 401);
console.log(`${seen} answers give the figure they stand behind; at most ${facilities} health facilities in one list; nothing outside the area, nothing for partners and the access administrator\nall passed`);
