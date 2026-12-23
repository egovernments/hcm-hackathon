import { expect, it } from "vitest";
import { makeIssue } from "../test/fixtures";
import { decisionsOf, isForNow, standingOf, stillToCheck, suggestionsOf } from "./suggestions";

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
