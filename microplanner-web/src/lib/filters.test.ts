import { describe, expect, it } from "vitest";
import { makeIssue, makePlace } from "../test/fixtures";
import { countBy, filterIssues, filterSites, matches, normalise } from "./filters";

describe("matches", () => {
  it("ignores case, accents and extra spaces", () => {
    expect(normalise("  Dembé   Nord ")).toBe("dembe nord");
    expect(matches("Dembé", "dembe")).toBe(true);
  });

  it("needs every word of the query, in any order", () => {
    expect(matches("Kalgoa 1 (HA Alpha)", "alpha kalgoa")).toBe(true);
    expect(matches("Kalgoa 1 (HA Alpha)", "alpha beta")).toBe(false);
    expect(matches("anything", "  ")).toBe(true);
  });
});

describe("filterSites", () => {
  const alpha = makePlace({
    id: "s_a1",
    level: "site",
    name: "Site Alpha 1",
    parent_id: "ha_a",
    parent_name: "HA Alpha",
  });
  const beta = makePlace({ id: "s_b1", level: "site", name: "Site Beta 1", parent_id: "ha_b", parent_name: "HA Beta" });
  const kalgoa = makePlace({ id: "v1", name: "Kalgoa 1", served_by_id: "s_a1", boundary_code: "TST_A_V1" });
  const dembe = makePlace({ id: "v2", name: "Dembé", served_by_id: "s_a1", boundary_code: "TST_A_V3" });
  const mouroum = makePlace({ id: "v3", name: "Mouroum", served_by_id: "s_b1", parent_id: "ha_b" });
  const sites = [alpha, beta];
  const villages = [kalgoa, dembe, mouroum];

  it("shows every site with all its villages without a filter", () => {
    const found = filterSites(sites, villages, { query: "", areaId: "" });
    expect(found.map((f) => [f.site.name, f.villages.length, f.byVillage])).toEqual([
      ["Site Alpha 1", 2, false],
      ["Site Beta 1", 1, false],
    ]);
  });

  it("finds a site by a village's name, with only that village, and opens it", () => {
    expect(filterSites(sites, villages, { query: "dembe", areaId: "" })).toEqual([
      { site: alpha, villages: [dembe], byVillage: true },
    ]);
  });

  it("finds a village by its HCM code", () => {
    expect(filterSites(sites, villages, { query: "tst_a_v1", areaId: "" })[0]?.villages).toEqual([kalgoa]);
  });

  it("keeps all villages when the site itself matches", () => {
    expect(filterSites(sites, villages, { query: "alpha", areaId: "" })).toEqual([
      { site: alpha, villages: [kalgoa, dembe], byVillage: false },
    ]);
  });

  it("filters by health area", () => {
    expect(filterSites(sites, villages, { query: "", areaId: "ha_b" }).map((f) => f.site.name)).toEqual([
      "Site Beta 1",
    ]);
  });
});

describe("filterIssues", () => {
  const transport = makeIssue({
    id: "1",
    severity: "info",
    rule: "transport_suggestion",
    message: "Site Alpha 1: 12 trips",
  });
  const missing = makeIssue({
    id: "2",
    severity: "blocking",
    rule: "missing_from_file",
    message: "Tikem Sud is missing",
  });
  const gap = makeIssue({ id: "3", severity: "warning", rule: "source_gap_golden", message: "Kalgoa 1: 900 people" });
  const issues = [transport, missing, gap];

  it("filters by severity, rule and words", () => {
    expect(filterIssues(issues, { query: "", severity: "blocking", rule: "" })).toEqual([missing]);
    expect(filterIssues(issues, { query: "", severity: "all", rule: "source_gap_golden" })).toEqual([gap]);
    expect(filterIssues(issues, { query: "alpha trips", severity: "all", rule: "" })).toEqual([transport]);
    expect(filterIssues(issues, { query: "", severity: "all", rule: "" })).toHaveLength(3);
  });

  it("counts issues by rule, most first", () => {
    expect(countBy([transport, transport, gap], (i) => i.rule)).toEqual([
      ["transport_suggestion", 2],
      ["source_gap_golden", 1],
    ]);
  });
});
