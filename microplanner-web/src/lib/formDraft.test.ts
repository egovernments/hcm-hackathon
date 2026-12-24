import { expect, it } from "vitest";
import type { FormTemplate } from "../api/collectTypes";
import { makeForm, OFFERED } from "../test/collectFixtures";
import { ask, fromForm, fromTemplate, layoutOf, require } from "./formDraft";

const [QUICK, STANDARD] = OFFERED.templates as [FormTemplate, FormTemplate];
const MARKET = { label: "Market day", kind: "text" as const, required: false, options: [] };

it("starts from a form of the campaign and keeps the questions of the planner", () => {
  expect(fromTemplate(STANDARD, [MARKET])).toEqual({
    based_on: "standard",
    fields: STANDARD.fields,
    required: ["population", "site"],
    own_questions: [MARKET],
  });
});

it("asks for a position with both numbers or not at all", () => {
  const with_position = ask(fromTemplate(QUICK), OFFERED, "lat", true);
  expect(with_position.fields).toEqual(["population", "lat", "lon"]);
  expect(require(with_position, "lon", true).required).toEqual(["population", "lat", "lon"]);
  expect(ask(with_position, OFFERED, "lon", false).fields).toEqual(["population"]);
});

it("a question about a site needs the sites", () => {
  expect(ask(fromTemplate(QUICK), OFFERED, "transport_mode", true).fields).toEqual([
    "population",
    "transport_mode",
    "site",
  ]);
  const without = ask(fromTemplate(STANDARD), OFFERED, "site", false);
  expect(without.fields).toEqual(["population", "distance_to_site_km"]);
  expect(without.required).toEqual(["population"]); // what is not asked can't be required
});

it("the preview has the questions in the order they are asked", () => {
  const layout = layoutOf(fromTemplate(STANDARD, [MARKET]), OFFERED);
  expect(layout.sites.map((q) => q.key)).toEqual(["transport_mode"]);
  expect(layout.villages.map((q) => [q.key, q.required])).toEqual([
    ["population", true],
    ["site", true],
    ["distance_to_site_km", false],
    ["own_1", false],
  ]);
});

it("a new village must always say where it is", () => {
  const layout = layoutOf(fromTemplate(QUICK, [MARKET]), OFFERED);
  expect(layout.villages.map((q) => q.key)).toEqual(["population", "own_1"]);
  expect(layout.new_villages.map((q) => [q.key, q.required])).toEqual([
    ["population", true],
    ["lat", true],
    ["lon", true],
    ["own_1", false],
  ]);
});

it("a saved form can be changed again", () => {
  const draft = fromTemplate(STANDARD, [MARKET]);
  const again = fromForm(makeForm({ layout: layoutOf(draft, OFFERED) }));
  expect(new Set(again.fields)).toEqual(new Set(draft.fields));
  expect({ ...again, fields: [] }).toEqual({ ...draft, fields: [] });
});
