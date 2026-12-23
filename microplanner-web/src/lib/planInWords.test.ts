import { describe, expect, it } from "vitest";
import { makeIssue, makePlace, makePlan, makeRate, makeSummary } from "../test/fixtures";
import { planInWords } from "./planInWords";

const site = makePlace({
  id: "loc_site_a1",
  level: "site",
  name: "Site Alpha 1",
  served_by_id: null,
  boundary_code: null,
  values: {
    population: 2331,
    households: 466,
    nets: 1166,
    bales: 24,
    teams: 1,
    agents: 2,
    days: 7,
    trips: 12,
    transport_mode: "motorbike",
  },
});
const near = makePlace({ id: "v1", name: "Kalgoa 1", values: { population: 900, distance_to_site_km: 2 } });
const far = makePlace({ id: "v2", name: "Dembe", boundary_code: null, values: { population: 600 } });
const area = makePlace({ id: "loc_ha_a", level: "health_area", name: "HA Alpha", parent_id: null, served_by_id: null });
const summary = makeSummary({ population: 2331, nets: 1166, bales: 24, teams: 1, agents: 2, trips: 12 });

describe("planInWords", () => {
  const words = planInWords(makePlan(), summary, [site, near, far, area], [], [makeRate("distribution_days", 8)]);

  it("sums the plan up in one sentence", () => {
    expect(words.intro).toBe(
      "Test District: 2,331 people in 2 villages, served by 1 site in 1 health area. You need 1,166 nets (24 bales), " +
        "1 team with 2 distributors, and 12 trips to bring the nets.",
    );
  });

  it("describes each site with its villages and distances", () => {
    expect(words.sites).toHaveLength(1);
    expect(words.sites[0]?.heading).toBe("Site Alpha 1 (HA Alpha)");
    expect(words.sites[0]?.lines).toContain(
      "Distances to the site: Kalgoa 1 2 km, Dembe not known. The farthest is Kalgoa 1, 2 km away.",
    );
    expect(words.sites[0]?.lines).toContain("1,166 nets = 24 bales, brought in 12 trips by motorbike.");
  });

  it("lists what to watch: tight days, villages HCM lacks, unknown distances", () => {
    expect(words.watch).toEqual([
      "Site Alpha 1 needs 7 of the 8 distribution days: little room if something slips.",
      "Dembe is not in HCM yet. It is planned, but HCM must add it before the campaign.",
      "Dembe: distance to its site is not known.",
    ]);
  });

  it("does not give the distance to the old site of a village that moved", () => {
    const moved = { ...near, moved_by: "u_test" };
    const { sites, watch } = planInWords(makePlan(), summary, [site, moved, area], [], []);
    expect(sites[0]?.lines).toContain("Distances to the site: Kalgoa 1 not known.");
    expect(watch).toContain("Kalgoa 1: distance to its site is not known.");
  });

  it("mentions open suggestions", () => {
    const withIssue = planInWords(makePlan(), summary, [site, near, area], [makeIssue()], []);
    expect(withIssue.watch).toContain("1 suggestion not decided yet.");
  });
});
