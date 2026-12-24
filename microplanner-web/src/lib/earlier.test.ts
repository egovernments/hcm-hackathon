import { describe, expect, it } from "vitest";
import type { EarlierPlace } from "../api/types";
import { makePlace } from "../test/fixtures";
import { earlierPlaceTarget, sortForSite } from "./earlier";

function makeEarlier(overrides: Partial<EarlierPlace> = {}): EarlierPlace {
  return {
    code: "FAC_1",
    name: "Post Alpha",
    type: null,
    is_permanent: true,
    health_area: null,
    boundary_code: "TST_A_V1",
    village: "Kalgoa 1",
    latitude: null,
    longitude: null,
    ...overrides,
  };
}

const villages = [
  makePlace({ id: "loc_v1", boundary_code: "TST_A_V1" }),
  makePlace({ id: "loc_v2", name: "Kalgoa 2", boundary_code: "TST_A_V2" }),
];

describe("earlierPlaceTarget", () => {
  it("uses the facility's own position when both coordinates are known", () => {
    expect(earlierPlaceTarget(makeEarlier({ latitude: 10.5, longitude: 15.25 }), villages)).toEqual({
      latitude: 10.5,
      longitude: 15.25,
    });
  });

  it("falls back to the plan village with the same HCM code", () => {
    expect(earlierPlaceTarget(makeEarlier({ boundary_code: "TST_A_V2" }), villages)).toEqual({
      located_in_id: "loc_v2",
    });
    expect(earlierPlaceTarget(makeEarlier({ boundary_code: "TST_A_V2", latitude: 10.5 }), villages)).toEqual({
      located_in_id: "loc_v2",
    });
  });

  it("is null when neither a position nor the village is known", () => {
    expect(earlierPlaceTarget(makeEarlier({ boundary_code: "TST_Z_V9" }), villages)).toBeNull();
    expect(earlierPlaceTarget(makeEarlier(), [])).toBeNull();
  });
});

describe("sortForSite", () => {
  const site = makePlace({ id: "loc_site_a1", level: "site", name: "Site Alpha 1", parent_name: "HA Alpha" });

  it("puts the site's own health area first, then sorts by name", () => {
    const places = [
      makeEarlier({ code: "1", name: "Zeta post", boundary_code: "TST_B_V1" }),
      makeEarlier({ code: "2", name: "Delta post", boundary_code: "TST_A_V3" }),
      makeEarlier({ code: "3", name: "Alpha post", boundary_code: "TST_B_V2" }),
      makeEarlier({ code: "4", name: "Beta post", boundary_code: "TST_C_V1", health_area: "HA Alpha" }),
    ];
    expect(sortForSite(places, site, "TST_A").map((p) => p.code)).toEqual(["4", "2", "3", "1"]);
    expect(places.map((p) => p.code)).toEqual(["1", "2", "3", "4"]); // not sorted in place
  });

  it("without an area code, only the health area name counts", () => {
    const places = [
      makeEarlier({ code: "1", name: "Alpha post", boundary_code: "TST_A_V1" }),
      makeEarlier({ code: "2", name: "Beta post", health_area: "HA Alpha" }),
    ];
    expect(sortForSite(places, site, null).map((p) => p.code)).toEqual(["2", "1"]);
  });
});
