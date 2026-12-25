// A list by district about one ward shows the ward. Its heading and the line under it name that level; every other heading stays as it was written.
import test from "node:test"; import assert from "node:assert/strict";
import { part, titled } from "../src/read/html.mjs";
const eq = (dimension, value) => ({ dimension, op: "eq", value }), STATE = eq("state", "Zemebodor"), DISTRICT = eq("lga", "Belepim"), WARD = eq("ward", "Belozu"), CLINIC = eq("facility", "Fliatte Clinic");
const list = (title, filters, dimension = "lga", more = {}) => ({ id: "s1", title, show: "table", query: { kind: "breakdown", dimension, measure: "target_achievement", filters, ...more } });
const drawn = (s, group = "Belepim") => part(s, { ok: true, data: { rows: [{ group, value: 0.806 }], measures: [], format: "percent" } }, { labels: new Map([["target_achievement", "Target achievement"]]), formats: new Map() });
test("a state and a district report keep the heading, a ward's and a clinic's name their level", () => {
  for (const [filters, title, line] of [[[], "Results by district", "district"], [[STATE], "Results by district", "district"], [[STATE, DISTRICT], "Results by district", "district"], [[STATE, DISTRICT, WARD], "Results by ward", "ward"], [[STATE, DISTRICT, WARD, CLINIC], "Results by health facility", "health facility"]]) {
    const h = drawn(list("Results by district", filters)); assert.match(h, new RegExp(`<h2>${title}</h2>`)); assert.match(h, new RegExp(`Target achievement, by ${line}<`));
  }
});
test("the row under it is the place the heading names", () => assert.match(drawn(list("Results by district", [DISTRICT, WARD])), /Results by ward[\s\S]*Belozu, in Belepim/));
test("a state's list about one district", () => assert.equal(titled(list("Results by state", [DISTRICT], "state")), "Results by district"));
test("several, and at the start", () => assert.equal(titled(list("Districts below target", [WARD])), "Wards below target"));
test("other titles stay", () => { for (const t of ["What happened", "Belepim district office's list".replace("district ", "")]) assert.equal(titled(list(t, [WARD])), t); assert.equal(titled(list("Results by district", [{ dimension: "ward", op: "in", value: ["A", "B"] }])), "Results by district"); assert.equal(titled({ title: "Results by district", show: "text", text: "x" }), "Results by district"); });
