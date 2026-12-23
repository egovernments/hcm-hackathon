import { describe, expect, it } from "vitest";
import { makePlace } from "../test/fixtures";
import { filterSites, matches, normalise } from "./filters";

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
