import { describe, expect, it } from "vitest";
import { hashOf, readHash, stepFor, stepName, stepsOf, type Route } from "./route";

describe("routes", () => {
  it.each<[string, Route]>([
    ["#/", { page: "home" }],
    ["#/new", { page: "new" }],
    ["#/p/mp_1/plan", { page: "plan", id: "mp_1", step: "plan" }],
    ["#/p/mp_1/review", { page: "plan", id: "mp_1", step: "review" }],
    // Names the steps had before: old links still open the right page.
    ["#/p/mp_1/suggestions", { page: "plan", id: "mp_1", step: "review" }],
    ["#/p/mp_1/decisions", { page: "plan", id: "mp_1", step: "review" }],
    ["#/p/mp_1/check", { page: "plan", id: "mp_1", step: "finish" }],
    ["#/p/mp_1/final", { page: "plan", id: "mp_1", step: "finish" }],
    ["#/p/mp_1/output", { page: "plan", id: "mp_1", step: "finish" }],
    ["#/p/mp_1", { page: "plan", id: "mp_1", step: null }],
    ["#/p/mp_1/plan?area=loc_ha_b", { page: "plan", id: "mp_1", step: "plan", area: "loc_ha_b" }],
    ["#/p/mp_1/answers?area=ca_1", { page: "plan", id: "mp_1", step: "answers", area: "ca_1" }],
    ["#/fill/ca_1.1.a-b_c", { page: "fill", token: "ca_1.1.a-b_c" }],
    ["#/fill", { page: "fill", token: "" }],
    ["#/overview", { page: "overview", id: null }],
    ["#/overview/mp_1", { page: "overview", id: "mp_1" }],
    ["#/master-data", { page: "masterData" }],
    ["#/p/mp_1/try?from=decisions", { page: "try", id: "mp_1", from: "review" }],
    ["#/p/mp_1/try?from=nowhere", { page: "try", id: "mp_1", from: null }],
  ])("reads %s", (hash, route) => {
    expect(readHash(hash)).toEqual(route);
  });

  it("writes every route so that it reads back the same", () => {
    const routes: Route[] = [
      { page: "home" },
      { page: "new" },
      { page: "plan", id: "mp_1", step: "finish" },
      { page: "fill", token: "ca_1.1.a-b_c" },
      { page: "plan", id: "mp_1", step: "plan", area: "loc_ha_b" },
      { page: "overview", id: null },
      { page: "overview", id: "mp_1" },
      { page: "masterData" },
      { page: "try", id: "mp_1", from: "finish" },
      { page: "try", id: "mp_1", from: null },
    ];
    for (const route of routes) expect(readHash(`#${hashOf(route)}`)).toEqual(route);
  });

  it("falls back to the home page for an unknown address", () => {
    expect(readHash("#/somewhere/else")).toEqual({ page: "home" });
    expect(readHash("#/p/mp_1/people")).toEqual({ page: "plan", id: "mp_1", step: "answers" }); // its old name
    expect(readHash("#/p/mp_1/unknown")).toEqual({ page: "plan", id: "mp_1", step: null });
  });
});

describe("the steps", () => {
  it("differ only in where the numbers come from", () => {
    const names = (source: "files" | "collect") => stepsOf(source).map((s) => s.name);
    expect(names("files").slice(0, 5)).toEqual(["Set up", "Files", "Columns", "Places", "Plan"]);
    expect(names("collect").slice(0, 4)).toEqual(["Set up", "Form", "Answers", "Plan"]);
    expect(names("collect").slice(3)).toEqual(names("files").slice(4));
    expect(names("files")).toHaveLength(7);
  });

  it("leads to the answers where a plan from files leads to its files", () => {
    expect(stepFor("columns", "collect")).toBe("answers");
    expect(stepName("places", "collect")).toBe("Answers");
    expect(stepFor("answers", "files")).toBe("files");
    expect(stepFor("finish", "collect")).toBe("finish");
  });
});
