// "Where it comes from", against the running app: numbers in a calculation give the figure beside them, partners get none, a wider area is never shown,
// every table named is one the catalogue names, and nothing is said about a report nobody signed in for. Writes nothing.
//   node test/explain.mjs [address]     as for the other tests, see who.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { B, at, ok } from "./who.mjs";
import { bare, marks, workOut } from "../explain.mjs";
const n = (s) => Number(s.replace(/[,%]/g, "")), cat = readFileSync(join(import.meta.dirname, "../../../app/catalogue/catalogue.json"), "utf8"), sources = JSON.parse(cat).entities.map((e) => e.source?.postgres ?? "").join(" ");
const parts = async (who, type) => { const s = await ok(B, who, `/api/setup?type=${type}`); return { s, l: (await ok(B, who, "/api/explain", { spec: s.spec, dates: null })).parts }; };

assert.equal(bare("(a / b) * (c / c)"), "a / b"); assert.equal(workOut("(a / b) * (c / c)", { a: 1, b: 4 }), 0.25); assert.equal(workOut("a / b", { a: 1 }), null); assert.equal(workOut("a / b", { a: 1, b: 0 }), null);
const page = (t) => `<page width="100" height="200">${t}</page>`, block = (x, y, t) => `<block xMin="${x}" yMin="${y}" xMax="0" yMax="0"><line xMin="${x}" yMin="${y}" xMax="0" yMax="0">${t.split(" ").map((w) => `<word xMin="0">${w}</word>`).join("")}</line></block>`;
assert.deepEqual(marks(page(block(10, 20, "1. By ward") + block(90, 20, "3")) + page(block(10, 50, "1. By ward")), [{ id: "a", title: "By ward" }]), { a: { page: 2, x: 0.1, y: 0.25 } }); // not in the contents
for (const t of ["By ward, 31 August 2026", "By ward, whole campaign", "By ward, Cycle 3, 27 to 31 August 2026", "By ward, 25 to 31 August 2026", "By ward, 2 July to 31 August 2026", "By ward, on 31 August 2026", "By ward, up to 31 August 2026", "By ward, Cycle 3, 27 to 3…"]) assert.deepEqual(marks(page(block(10, 50, `2. ${t}`)), [{ id: "a", title: "By ward" }]), { a: { page: 1, x: 0.1, y: 0.25 } }, t); // the file adds its dates
assert.deepEqual(marks(page(block(10, 50, "Synced by 17:00, 31 August 2026")) + page(block(10, 80, "Synced by 17:00")), [{ id: "a", title: "Synced by 17:00" }]), { a: { page: 1, x: 0.1, y: 0.25 } }); // at the figure, not in the list of terms behind it
const twice = [{ id: "k", title: "Never synced", show: "kpi" }, { id: "l", title: "Never synced", show: "table" }], tile = block(10, 20, "Never synced, once per cycle, Cycle 3, 27 to 3…"), heading = block(10, 50, "4. Never synced, Cycle 3, 27 to 31 August 2026");
assert.deepEqual(marks(page(tile + heading), twice), { k: { page: 1, x: 0.1, y: 0.1 }, l: { page: 1, x: 0.1, y: 0.25 } }); assert.deepEqual(marks(page(heading), twice), { l: { page: 1, x: 0.1, y: 0.25 } }); // a figure the file leaves out never borrows the list's place
assert.deepEqual(marks(page(block(10, 50, "6. Anomalies: worth checking")), [{ id: "a", title: "Anomalies: worth checking", show: "kpi" }]), { a: { page: 1, x: 0.1, y: 0.25 } }); // a figure under a heading of its own
assert.deepEqual(marks(page(block(10, 20, "How the numbers were worked out") + block(10, 50, "Never synced, once per cycle")), twice), {});
assert.deepEqual(Object.keys(marks(page(block(10, 50, "Of these, rounds with exactly 3 in a minute, twice…")), [{ id: "a", title: "Of these, rounds with more than 3 in a minute", show: "kpi" }, { id: "b", title: "Of these, rounds with exactly 3 in a minute, twice or more", show: "kpi" }])), ["b"]);
for (const t of ["By ward, look here first", "31 August 2026", "By ward and day, 31 August 2026", "By ward and day, 31 Aug…"]) assert.deepEqual(marks(page(block(10, 50, t)), [{ id: "a", title: "By ward" }]), {}, t);

let seen = 0; const all = {};
for (const who of ["national", "district"]) for (const type of ["t_campaign-review", "t_performance-by-area", "t_stock-ledger", "t_registration"]) {
  const { s, l } = await parts(who, type); assert.equal(l.length, s.spec.sections.length); all[`${who} ${type}`] = l;
  for (const p of l) {
    assert.ok(p.plain, p.title); for (const x of p.sources) for (const t of x.tables) assert.ok(sources.includes(t), t);
    const m = p.calculation && /^([\d,.%]+) ÷ ([\d,.%]+) = ([\d,.]+)%$/.exec(p.calculation.numbers); if (m) { seen++; assert.ok(Math.abs((n(m[1]) / n(m[2])) * 100 - n(m[3])) < 0.06, p.calculation.numbers); }
  }
}
assert.ok(seen >= 4, `only ${seen} calculations with numbers`);
const first = (who) => all[`${who} t_campaign-review`].find((p) => p.title === "Target achievement").calculation.numbers; assert.notEqual(first("national"), first("district"), "a district sees its own numbers");
for (const type of ["t_daily-progress", "t_stock-ledger"]) { const { s } = await parts("national", type), m = (await ok(B, "national", "/api/preview", { spec: s.spec, dates: { from: s.lastDay, to: s.lastDay } })).marks; assert.ok(Object.keys(m).length >= s.spec.sections.length - 2, `${type} for one day: only ${Object.keys(m).length} of ${s.spec.sections.length} parts have their number`); }
const { s, l } = await parts("partner", "t_partner-summary"); assert.ok(l.length); assert.ok(l.every((p) => !p.calculation), "partners get no counts here");
const theirs = await ok(B, "national", "/api/explain", { spec: { ...s.spec, audience: "partner" }, dates: null }); assert.ok(theirs.parts.every((p) => !p.calculation));
assert.equal((await at(B, null, "/api/explain", { spec: s.spec })).status, 401);
// The question sent to the data service: with each person's own area limit, for nobody who may not see the figure, and not even in the answer.
const limit = (p) => p.asked?.find((a) => a.label === "Area limit")?.value ?? "", figs = (who) => all[`${who} t_campaign-review`].filter((p) => p.kind !== "Words");
assert.ok(figs("national").every((p) => /^None/.test(limit(p)))); assert.ok(figs("district").every((p) => /^Only Belepim, Zemebodor/.test(limit(p))), "a district's question holds its own area"); assert.ok(!JSON.stringify(figs("district").map((p) => p.asked)).includes("Kelodor"));
const dates = (l) => l.filter((p) => p.asked).map((p) => p.asked.find((a) => a.label === "Dates").value), picked = (await ok(B, "district", "/api/explain", { spec: (await ok(B, "district", "/api/setup?type=t_campaign-review")).spec, dates: { from: "2026-08-27", to: "2026-08-30" } })).parts;
for (const d of dates([...figs("national"), ...figs("district")])) assert.match(d, /\d{4} \(.+\)$/, "without chosen dates: the range, and what it is");
assert.ok(dates(picked).includes("27 to 30 August 2026")); for (const d of dates(picked)) assert.match(d, /30 August 2026$|\)$/, "chosen dates end on the day chosen; a figure known only by cycle names its cycle");
for (const x of [l, theirs.parts]) assert.ok(!JSON.stringify(x).includes('"asked"'), "partners and partner versions get no question");
const a0 = await ok(B, "admin", "/api/setup?type=t_campaign-review"), a1 = await ok(B, "admin", "/api/explain", { spec: a0.spec, dates: null }); assert.ok(a1.parts.length && !JSON.stringify(a1).includes('"asked"'), "nor does somebody who sets up without seeing figures");
console.log(`${seen} calculations give their figure; national ${first("national")}, district ${first("district")}; partners get none\nall passed`);
