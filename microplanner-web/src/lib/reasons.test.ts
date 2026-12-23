import { describe, expect, it } from "vitest";
import { makeIssue } from "../test/fixtures";
import { mapWords, reasonOf } from "./reasons";

const campaign = { source: "hcm_golden_set", year: 2025, value: 1040 };

describe("reasonOf", () => {
  it("names the last campaign, its year and the limit, and what a no costs", () => {
    const gap = makeIssue({
      rule: "source_gap_golden",
      evidence: { ours: 900, threshold_percent: 15, baseline: campaign },
    });
    const reason = reasonOf(gap);
    expect(reason.source).toMatch(/last campaign \(2025\).*more than 15% apart/);
    expect(reason.loss).toContain("140 people get no net");
    expect(reason.estimate).toBe(false);
    const lower = { ...gap, evidence: { ...gap.evidence, ours: 2000 } };
    expect(reasonOf(lower).loss).toBe("The plan keeps your number.");
  });

  it("says that houses seen from space are an estimate, and which data it is", () => {
    const missed = makeIssue({ rule: "missed_settlement", evidence: { people_per_building: 4 } });
    const reason = reasonOf(missed, "Google Open Buildings, 2025");
    expect(reason.estimate).toBe(true);
    expect(reason.source).toMatch(/\(Google Open Buildings, 2025\).*4 per house/);
    const camp = makeIssue({ rule: "add_booth", evidence: { people_gained: 600, reach_km: 3 } });
    expect(reasonOf(camp).loss).toBe("600 people stay more than 3 km from their site.");
  });

  it("does not say that a village is not in the file when its row only has no number", () => {
    const reason = (evidence: object) => reasonOf(makeIssue({ rule: "missing_from_file", evidence: { ...evidence } }));
    expect(reason({}).source).toContain("not in your file");
    expect(reason({ row_in_file: 11 }).source).toMatch(/next to row 11 of your file\.$/);
  });

  it("has all parts for every kind, also without facts or for a new kind", () => {
    const rules = [
      ..."source_gap_golden missing_from_file area_missing_from_file area_gap_worldpop transport_suggestion".split(" "),
      ..."missed_settlement village_not_in_plan add_booth closer_site move_site low_site_coverage".split(" "),
      ..."last_site_place site_without_position too_few_villages_on_map coordinates_swapped".split(" "),
      ..."coordinates_far_away default_value_used distance_to_old_site file_rate_differs".split(" "),
      ..."village_without_population a_new_rule".split(" "),
    ];
    for (const rule of rules) {
      const { source, matters } = reasonOf(makeIssue({ rule, evidence: {} }));
      expect(source, rule).not.toMatch(/undefined|NaN/);
      expect(source && matters, rule).toBeTruthy();
    }
  });
});

it("explains the map, also of a kind it does not know", () => {
  expect(mapWords("add_booth").ring).toBe("The place for the camp");
  expect(mapWords("a_new_rule").ring).toBe("The place of this question");
});

describe("transport suggestion (L9)", () => {
  it("says the road and the cost count once the plan has costs", () => {
    const old = reasonOf(
      makeIssue({ rule: "transport_suggestion", evidence: { current: { vehicle: "motorbike", trips: 12 } } }),
    );
    expect(old.source).toContain("We do not know the road");
    const now = reasonOf(
      makeIssue({
        rule: "transport_suggestion",
        evidence: { current: { vehicle: "motorbike", trips: 12, transport_cost: 46800 } },
      }),
    );
    expect(now.source).toContain("Only vehicles that can use that road are suggested");
    expect(now.source).not.toContain("We do not know the road");
  });
});
