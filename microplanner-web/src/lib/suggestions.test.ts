import { describe, expect, it } from "vitest";
import { makeIssue } from "../test/fixtures";
import { decisionsOf, isForNow, restsOnAssumed, standingOf, stillToCheck, suggestionsOf } from "./suggestions";

const asked = { asked_team_at: "2026-12-23T12:00:00Z", asked_team_by: "u_test" };
const issues = [
  makeIssue({ id: "new" }),
  makeIssue({ id: "asked", ...asked }),
  makeIssue({ id: "yes", status: "accepted", decided_by: "u_test" }),
  makeIssue({ id: "no", status: "rejected", decided_by: "u_test" }),
  makeIssue({ id: "gone", status: "accepted", decided_by: "engine" }),
  makeIssue({ id: "desk", step: "decision" }),
  makeIssue({ id: "for_now", step: "decision", status: "accepted", decided_by: "u_test", ...asked }),
];

it("lists the suggestions and what the team was asked about, with where each one stands", () => {
  expect(suggestionsOf(issues).map((i) => [i.id, standingOf(i)])).toEqual([
    ["new", "new"],
    ["asked", "team"],
    ["yes", "confirmed"],
    ["no", "not_needed"],
    ["for_now", "team"],
  ]);
  expect(stillToCheck(issues).map((i) => i.id)).toEqual(["new", "asked", "for_now"]);
  expect(issues.filter(isForNow).map((i) => i.id)).toEqual(["for_now"]);
  expect(decisionsOf(issues).map((i) => i.id)).toEqual(["desk", "for_now"]);
});

describe("a vehicle suggestion made with assumed facts", () => {
  const suggestion = makeIssue({
    id: "iss_t",
    rule: "transport_suggestion",
    location_id: "loc_site_a1",
    step: "suggestion",
  });
  const assumed = (field: string, status = "open") =>
    makeIssue({
      rule: "default_value_used",
      field,
      status,
      evidence: { location_ids: ["loc_site_a1", "loc_site_b1"] },
    });

  it("names the road and the depot distance while they are only defaults", () => {
    expect(restsOnAssumed(suggestion, [suggestion, assumed("access"), assumed("depot_distance_km")])).toEqual([
      "access",
      "depot_distance_km",
    ]);
  });

  it("says nothing once they are answered, about another site, or for another kind of suggestion", () => {
    expect(restsOnAssumed(suggestion, [assumed("access", "accepted"), assumed("transport_mode")])).toEqual([]);
    expect(restsOnAssumed({ ...suggestion, location_id: "loc_other" }, [assumed("access")])).toEqual([]);
    expect(restsOnAssumed({ ...suggestion, rule: "add_booth" }, [assumed("access")])).toEqual([]);
  });
});
