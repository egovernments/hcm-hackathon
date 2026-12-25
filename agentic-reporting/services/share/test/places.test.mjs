// Lists of places are whole, or they say that they aren't. The made-up data service below cuts at 500 places without a word, as the real one does.
import test from "node:test";
import assert from "node:assert/strict";
import { makeLens } from "../lens.mjs";
import * as P from "../policy.mjs";
import { setup } from "./helpers.mjs";

const LEVELS = P.LEVELS, measures = ["target", "records", "success_rate"], json = (body) => new Response(JSON.stringify(body));
/** `rows` are the deepest places: { state, lga, ward, facility, community, target, records, success_rate }. `fail(query)` may answer in place of the data. */
function service(rows, { fail = () => null, levels = LEVELS } = {}) {
  const asked = [], sum = (l, m) => l.reduce((a, x) => a + (x[m] ?? 0), 0);
  const answer = (q) => {
    asked.push(q); const no = fail(q); if (no) return no;
    const mine = rows.filter((r) => (q.filters ?? []).every((f) => !(f.dimension in r) || [f.value].flat().includes(r[f.dimension]))), groups = new Map();
    for (const r of mine) { const k = JSON.stringify([r[q.dimension], q.by && r[q.by]]); groups.set(k, [...groups.get(k) ?? [], r]); }
    const names = new Set([...new Set(mine.map((r) => r[q.dimension]))].sort().slice(0, q.limit));
    return { ok: true, data: { rows: [...groups].map(([k, l]) => { const [group, series] = JSON.parse(k); return { group, ...(q.by && { series }), value: sum(l, q.measure), values: Object.fromEntries((q.measures ?? []).map((m) => [m, sum(l, m)])), count: l.length }; }).filter((x) => names.has(x.group)) } };
  };
  const fetch = async (u, init) => init?.method === "POST" ? json({ results: Object.fromEntries(Object.entries(JSON.parse(init.body).queries).map(([k, q]) => [k, answer(q)])) })
    : json(new URL(u).pathname.endsWith("/explain") ? { ok: true } : { boards: [], catalogue: { measures: measures.map((key) => ({ key, label: key, entity: "performance", format: "number" })), dimensions: [...levels, "campaign"].map((key) => ({ key })) } });
  return { asked, lens: makeLens({ fetch, cataloguePath: "/none", keepAnswers: 0 }).as(P.person("national")) };
}
const pad = (i) => String(i).padStart(4, "0");
/** 700 facilities in two districts; those from number 600 on sent nothing. */
const many = Array.from({ length: 700 }, (_, i) => ({ state: "S", lga: `L${i % 2}`, ward: `W${i % 20}`, facility: `F${pad(i)}`, community: `C${pad(i)}`, target: 10, records: i < 600 ? 40 : 0, success_rate: i < 600 ? 1 : 0 }));
const about = { reach: "*", campaign: "SMC 2026", target: "target" };

test("places without records: none is missed after the 500th, and an alert reads every place too", async () => {
  const { lens } = service(many), wanted = many.slice(600).map((r) => r.facility), c = { measure: "success_rate", per: "facility", op: "above", value: 0.5 };
  assert.deepEqual((await lens.silent(c, about)).map((x) => x.key).sort(), wanted);
  assert.deepEqual((await lens.silent(c, { ...about, reach: "S|L1" })).map((x) => x.key).sort(), wanted.filter((_, i) => i % 2), "inside one district");
  assert.equal((await lens.silent({ ...c, per: "community" }, about)).length, 100, "communities too");
  assert.equal((await lens.check(c, about)).length, 600);
});

test("places without records: what couldn't be read is an error, never an empty list", async () => {
  const c = { measure: "success_rate", per: "facility", op: "below", value: 0.5 }, silent = (rows, o) => service(rows, o).lens.silent(c, about);
  await assert.rejects(silent(many.slice(0, 9), { fail: () => ({ ok: false, kind: "refused", code: "NOT_PERMITTED", error: "not yours" }) }), (e) => e.code === "QUERY" && !e.transient);
  await assert.rejects(silent(many.slice(0, 9), { fail: () => ({ ok: false, kind: "timeout", error: "too slow" }) }), (e) => e.code === "DATA_DOWN" && e.transient);
  await assert.rejects(silent(many, { fail: (q) => q.filters?.some((f) => f.value === "L1") && { ok: false, kind: "failed", error: "gone" } }), (e) => e.transient, "one half missing");
  await assert.rejects(silent(many.map((r) => ({ ...r, lga: "L", ward: "W" }))), { code: "TOO_MANY_PLACES" }, "more than 500 in one ward");
});

test("an alert that couldn't check for places without records says so, and still knows what it knew", async (t) => {
  const s = await setup(); t.after(s.stop); const r = await s.make("state"), when = { type: "condition", time: "07:00", condition: { measure: "success_rate", per: "ward", op: "below", value: 0.7 } };
  const id = (await s.call("state", "POST", "/schedules", { reportId: r.id, when, channel: "email", to: ["me"] })).body.schedule.id, last = async () => (await s.call("state", "GET", `/schedules/${id}/runs`)).body.runs[0], unsure = /Which places have sent no records at all couldn't be checked\./;
  s.data.silent = [{ group: "Belozu", value: 90, values: { records: 0 } }]; await s.goto("2026-12-22T06:00:05Z"); assert.equal(s.sent.length, 1);
  s.data.silentFails = { ok: false, kind: "refused", code: "NOT_PERMITTED", error: "no" }; await s.goto("2026-12-23T06:00:05Z");
  assert.equal(s.sent.length, 1); assert.equal((await last()).status, "not_met"); assert.match((await last()).reason, unsure);
  s.data.silentFails = null; await s.goto("2026-12-24T06:00:05Z"); assert.equal(s.sent.length, 1, "the same place isn't news after a day we couldn't look");
  s.data.wards.Pluarambo[1] = 0.6; s.data.silentFails = { ok: false, kind: "timeout", error: "slow" }; await s.goto("2026-12-25T06:00:05Z"); assert.equal(s.sent.length, 1, "tried again first");
  for (const at of ["06:01:10", "06:06:20", "06:21:30"]) await s.goto(`2026-12-25T${at}Z`);
  assert.equal(s.sent.length, 2, "what was found still goes out"); assert.match(s.sent[1].subject, /Pluarambo/); assert.match(s.sent[1].text, unsure);
  for (const at of ["06:00:05", "06:01:10", "06:06:20", "06:21:30"]) await s.goto(`2026-12-26T${at}Z`);
  assert.equal(s.sent.length, 2); assert.equal((await last()).status, "failed", "nothing found and not everything checked isn't \"not met\"");
});

test("the list of places: all of them past the 500th, each under its own place when names repeat", async () => {
  const twins = [["L0", "F-a"], ["L1", "F-b"]].map(([lga, facility]) => ({ state: "S", lga, ward: "Rampur", facility, community: `C-${facility}`, records: 1 }));
  const all = await service([...many, ...twins]).lens.areas(5), at = (level) => all.filter((a) => a.code.split("|").length === level).map((a) => a.code);
  assert.deepEqual([1, 2, 3, 4, 5].map((l) => at(l).length), [1, 2, 22, 702, 702]); assert.equal(all.cut, undefined);
  assert.ok(at(5).includes("S|L1|W19|F0699|C0699"));
  assert.deepEqual(at(4).filter((c) => c.includes("Rampur")), ["S|L0|Rampur|F-a", "S|L1|Rampur|F-b"]);
});

test("the list of places: when a level can't be read it says so, and nobody is told that a place doesn't exist", async (t) => {
  let down = true; const made = service(many, { fail: (q) => down && q.dimension === "community" && { ok: false, kind: "timeout", error: "slow" } }).lens;
  const cut = await made.areas(); assert.equal(cut.cut, 4); assert.equal(cut.filter((a) => a.code.split("|").length === 4).length, 700);
  assert.equal((await made.areas(4)).length, cut.length, "the levels that are whole can be used"); await assert.rejects(made.areas(5), (e) => e.code === "PLACES_CUT" && e.transient && /communities couldn't be read in full/.test(e.message));
  down = false; assert.equal((await made.areas(5)).cut, undefined, "a cut list isn't kept");
  const s = await setup(); t.after(s.stop); const get = async (who, path) => (await s.call(who, "GET", path)).body;
  assert.deepEqual([(await get("state", "/areas")).note, (await get("state", "/options")).areasCut], [undefined, undefined]);
  const s2 = await setup(); t.after(s2.stop); s2.data.placesFail = "ward"; const get2 = async (path) => (await s2.call("state", "GET", path)).body;
  const body = await get2("/areas"); assert.ok(Array.isArray(body.areas) && body.areas.length); assert.match(body.note, /^Not every place is listed: wards, health facilities and communities couldn't be read in full\.$/);
  assert.equal((await get2("/options")).areasCut, body.note); assert.equal((await get2("/areas?under=Zemebodor")).note, undefined, "the districts are whole"); assert.equal((await get2("/areas?under=Zemebodor%7CBelepim")).note, body.note);
});
