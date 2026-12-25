// "The question sent to the data service": only what the question holds, and nothing when it can't be told in full.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { explain, sent } from "../server/setup/explain.mjs";
const cat = JSON.parse(readFileSync(join(import.meta.dirname, "../../../app/catalogue/catalogue.json"), "utf8")), f = (dimension, value) => ({ dimension, op: "eq", value }), C = f("campaign", "SMC 2026"), MINE = [C, f("state", "Zemebodor"), f("lga", "Belepim")];
const told = (q, area = "Zemebodor|Belepim") => { const l = sent(q, { cat, area }); return l && Object.fromEntries(l.map((x) => [x.label, x.value])); }, q = { kind: "breakdown", measure: "refused", dimension: "ward", filters: MINE, limit: 5, sort: "desc", time: { from: "2026-07-02T00:00:00Z", to: "2026-09-01T00:00:00Z" } };

test("measure, grouping, filters, dates and the area limit, each once", () => {
  const t = told(q); assert.equal(t.Measures, "Refused"); assert.equal(t.Grouping, "Ward"); assert.equal(t.Filters, "Campaign is SMC 2026"); assert.equal(t.Dates, "2 July to 31 August 2026"); assert.match(t["Area limit"], /^Only Belepim, Zemebodor\./); assert.equal(t["At most"], "5 rows"); assert.match(t.Order, /^By refused, highest/);
  assert.match(told({ ...q, filters: [C] }, "*")["Area limit"], /^None/); assert.equal(told({ kind: "value", measure: "refused", filters: MINE }).Grouping, "None, one figure"); assert.equal(told({ kind: "series", measure: "refused", grain: "day", filters: MINE }).Grouping, "Each day");
});
test("dates are always a range, from the catalogue's own days", () => {
  const { time, ...open } = q, on = (...l) => ({ ...open, filters: [...MINE, ...l] }), dates = (x, c = cat) => sent(x, { cat: c, area: "Zemebodor|Belepim" })?.find((l) => l.label === "Dates").value, cycle = (op, value) => ({ dimension: "cycle", op, value });
  assert.equal(dates(open), "2 July to 31 August 2026 (the whole campaign)");
  assert.equal(dates(open, { ...cat, periods: [{ campaign: "SMC 2026", cycle: "Cycle 1", from: "2027-01-05", to: "2027-01-09" }] }), "5 to 9 January 2027 (the whole campaign)"); // read, not written here
  assert.equal(dates(on(cycle("eq", "Cycle 3"))), "27 to 31 August 2026 (Cycle 3)"); assert.equal(dates(on(cycle("in", ["Cycle 1", "Cycle 2"]))), "2 July to 3 August 2026 (Cycle 1, Cycle 2)");
  assert.equal(dates(on(cycle("neq", "Cycle 3"))), "2 July to 31 August 2026, less what the filters leave out");
  for (const periods of [undefined, [], cat.periods.filter((p) => p.campaign !== "SMC 2026")]) assert.equal(dates(open, { ...cat, periods }), "The whole campaign");
  assert.equal(dates({ ...open, measure: "past_nets" }), "The whole campaign"); // another campaign's days
});
test("chosen dates end on the last day asked for, not the day after", () => {
  const time = { from: "2026-08-27T00:00:00Z", to: "2026-09-01T00:00:00Z" }; assert.equal(told({ ...q, time }).Dates, "27 to 31 August 2026"); assert.equal(told({ ...q, time: { ...time, from: "2026-08-31T00:00:00Z" } }).Dates, "31 August 2026"); assert.equal(told({ ...q, time: { last: "3d" } }).Dates, "29 to 31 August 2026"); assert.equal(told({ ...q, time: { last: "some" } }), null);
  const s = { id: "a", show: "bar", query: { ...q, time } }; assert.ok(explain(s, { cat, spec: { sections: [s] }, upTo: "2026-08-31" }).filters.includes("Dates are 27 to 31 August 2026"));
});
test("a filter for a smaller or another place is a filter, not the limit", () => { assert.match(told({ ...q, filters: [...MINE, f("ward", "Belozu")] }).Filters, /Ward is Belozu/); assert.match(told({ ...q, filters: [C, f("state", "Zemebodor")] }, "*").Filters, /Zemebodor/); });
test("nothing is claimed when the area isn't in the question, or a part of it has no words here", () => {
  for (const x of [{ ...q, filters: [C] }, { ...q, filters: [C, f("state", "Zemebodor")] }, { ...q, filters: [C, f("state", "Zemebodor"), { dimension: "lga", op: "neq", value: "Belepim" }] }, { ...q, having: [] }, { ...q, compute: { steps: [{ op: "other" }] } }, {}, undefined]) assert.equal(told(x), null, JSON.stringify(x)); assert.equal(told(q, null), null);
});
