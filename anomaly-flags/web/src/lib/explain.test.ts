import { describe, expect, it } from "vitest";
import type { Evidence } from "../api/types";
import { detail } from "../test/fixtures";
import { ruleName, shortTitle, teamName, why } from "./explain";

const of = (rule_id: string, evidence: Evidence) => {
  const d = detail();
  return why({ ...d, flag: { ...d.flag, rule_id, evidence }, worker: { ...d.worker, area_name: "Ward 01" } });
};

describe("shortTitle", () => {
  // The left side is what app/engine.py writes today.
  it.each([
    ["RATE", "12 deliveries recorded within one minute (limit 8)", "12 deliveries in one minute"],
    ["LOAD_MISMATCH", "25 units unaccounted for (28% of load)", "25 units unaccounted for"],
    [
      "DUPLICATE_BENEFICIARY",
      "Beneficiary B-00071 has 2 successful deliveries in cycle 1",
      "Child B-00071 recorded 2 times",
    ],
    ["GEOFENCE", "4 deliveries up to 5.1 km from the assigned area", "4 deliveries up to 5.1 km from the area centre"],
    [
      "COVERAGE_GAP",
      "38% of assigned households visited by 15:00 (expected at least 60%)",
      "38% visited by 15:00, 60% expected",
    ],
    ["ODD_HOURS", "1 deliveries recorded outside 07:00-19:00", "1 delivery outside 07:00 to 19:00"],
    ["DOWN_SYNC", "No sync since 09:59 (limit 60 min)", "No sync since 09:59"],
  ])("%s", (rule_id, title, short) => expect(shortTitle({ rule_id, title })).toBe(short));
  it("keeps a title it does not recognise", () => {
    expect(shortTitle({ rule_id: "RATE", title: "Something new" })).toBe("Something new");
    expect(shortTitle({ rule_id: "NEW_RULE", title: "Something new" })).toBe("Something new");
  });
});

describe("why", () => {
  it("explains each rule from its evidence", () => {
    expect(of("RATE", { peak_per_minute: 12, limit: 8, minute: "11:20" })).toBe(
      "At 11:20, W-01 recorded 12 deliveries in a single minute. The limit is 8.",
    );
    expect(
      of("LOAD_MISMATCH", { issued: 90, delivered: 62, returned: 3, unaccounted: 25, tolerance_pct: 10 }),
    ).toContain("The remaining 25 are more than the 10%");
    expect(
      of("LOAD_MISMATCH", { issued: 50, delivered: 62, returned: 0, unaccounted: -12, tolerance_pct: 10 }),
    ).toContain("12 more than were issued");
    expect(of("GEOFENCE", { count: 4, max_distance_m: 5060, allowed_radius_m: 900 })).toBe(
      "W-01 recorded 4 deliveries up to 5.1 km from the centre of Ward 01. Up to 900 m is allowed.",
    );
    expect(of("COVERAGE_GAP", { visited: 15, assigned: 40, expected_min_pct: 60, checkpoint: "15:00" })).toContain(
      "15 of 40",
    );
    expect(of("ODD_HOURS", { times: ["05:40"], window: ["07:00", "19:00"] })).toContain(
      "at 05:40. Working hours are 07:00 to 19:00",
    );
    expect(of("DOWN_SYNC", { last_sync: "09:59", limit_minutes: 60 })).toContain("has not synced since");
    expect(of("DOWN_SYNC", { last_sync: "09:59", limit_minutes: 60, resumed: "13:35", gap_minutes: 216 })).toContain(
      "again at 13:35, after 3 h 36 min",
    );
  });
  it("says another team is involved without naming anyone", () => {
    const text = of("DUPLICATE_BENEFICIARY", {
      beneficiary: "B-1",
      cycle: 1,
      deliveries: [{ worker: "W-01", time: "14:20" }],
      cross_team_match: true,
    });
    expect(text).toBe(
      "Child B-1 has more than one successful delivery in cycle 1: W-01 at 14:20, and one from another team.",
    );
  });
  it("falls back to the rule's own description when the evidence is incomplete or the rule is unknown", () => {
    expect(of("RATE", { peak_per_minute: "many" })).toBe("Deliveries far from the assigned area.");
    expect(of("NEW_RULE", {})).toBe("Deliveries far from the assigned area.");
  });
});

it("names rules and teams, including ones it does not know", () => {
  expect(ruleName("GEOFENCE")).toBe("Out of area");
  expect(ruleName("NEW_RULE")).toBe("New rule");
  expect(teamName("T-SOUTH")).toBe("South team");
});
