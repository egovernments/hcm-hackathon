import { describe, expect, it } from "vitest";
import { makeIssue, makePlace } from "../test/fixtures";
import { placesToEnter } from "./byHand";

const siteA = makePlace({ id: "s1", level: "site", name: "Site Alpha 1" });
const onMap = makePlace({ id: "s2", level: "site", name: "Site Beta 1", latitude: 9.1, longitude: 15.1 });
const dembe = makePlace({ id: "v2", name: "Dembe" });
const places = [siteA, onMap, dembe];
const names = (rule: string, evidence: Record<string, unknown>, locationId: string | null = null) =>
  placesToEnter(makeIssue({ rule, evidence, location_id: locationId }), places).map((p) => p.name);

describe("placesToEnter", () => {
  it("lists the sites a question names, and only those still without a place", () => {
    const evidence = { location_ids: ["s1", "s2", "gone"] };
    expect(names("default_value_used", evidence)).toEqual(["Site Alpha 1", "Site Beta 1"]);
    expect(names("site_without_position", evidence)).toEqual(["Site Alpha 1"]);
  });

  it("says how far off the file is", () => {
    const issue = makeIssue({
      rule: "coordinates_far_away",
      evidence: { villages: [{ location_id: "v2", name: "Dembe", km_away: 120.4 }] },
    });
    expect(placesToEnter(issue, places)[0]?.hint).toContain("120.4 km");
  });

  it("offers every village without a place when too few are on the map", () => {
    expect(names("too_few_villages_on_map", {})).toEqual(["Dembe"]);
  });

  it("leaves out villages that were added meanwhile", () => {
    const evidence = {
      villages: [
        { name: " dembe ", row: 7 },
        { name: "Tikem Sud", row: 8 },
      ],
    };
    expect(names("village_without_population", evidence)).toEqual(["Tikem Sud"]);
    const hcm = { villages: [{ name: "Tikem Sud", boundary_code: "TST_B_V3", buildings: 41 }] };
    const [village] = placesToEnter(
      makeIssue({ rule: "village_not_in_plan", evidence: hcm, location_id: "loc_ha_b" }),
      places,
    );
    expect(village).toMatchObject({ areaId: "loc_ha_b", code: "TST_B_V3", hint: "41 houses" });
  });

  it("has nothing to enter for other questions, or evidence of another shape", () => {
    expect(names("closer_site", {})).toEqual([]);
    expect(names("default_value_used", { location_ids: "s1" })).toEqual([]);
    expect(names("village_not_in_plan", { villages: [null, {}] })).toEqual([]);
  });
});

describe("a site 0 km from its depot (L9)", () => {
  it("asks the distance for each site the question names", () => {
    const sites = [
      makePlace({ id: "loc_s1", level: "site", name: "Site A", served_by_id: null }),
      makePlace({ id: "loc_s2", level: "site", name: "Site B", served_by_id: null }),
    ];
    const issue = makeIssue({
      rule: "depot_distance_zero",
      field: "depot_distance_km",
      evidence: { site_count: 1, location_ids: ["loc_s2"] },
    });
    expect(placesToEnter(issue, sites).map((r) => r.name)).toEqual(["Site B"]);
  });
});
