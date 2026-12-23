// What is to check on the ground, and where each item stands. No UI here.

import type { Issue } from "../api/types";
import type { Tone } from "../labels";

export type Standing = "new" | "team" | "confirmed" | "not_needed";

export const STANDING: Record<Standing, { word: string; tone: Tone }> = {
  new: { word: "New", tone: "blue" },
  team: { word: "With the team", tone: "amber" },
  confirmed: { word: "Confirmed", tone: "green" },
  not_needed: { word: "Not needed", tone: "grey" },
};

const byEngine = (issue: Issue) => issue.status !== "open" && issue.decided_by === "engine";

/** Every suggestion, and the decisions the field team was asked about. What closed by itself is gone. */
export function suggestionsOf(issues: Issue[]): Issue[] {
  return issues.filter((i) => !byEngine(i) && (i.step === "suggestion" || i.asked_team_at !== null));
}

export function standingOf(issue: Issue): Standing {
  if (issue.asked_team_at !== null) return "team";
  if (issue.status === "open") return "new";
  return issue.status === "rejected" ? "not_needed" : "confirmed";
}

/** What nobody has looked at yet: the same items as in the Excel list of the server. */
export function stillToCheck(issues: Issue[]): Issue[] {
  return suggestionsOf(issues).filter((i) => ["new", "team"].includes(standingOf(i)));
}

/** The plan goes on with an answer for now, and the team checks it. */
export function isForNow(issue: Issue): boolean {
  return issue.asked_team_at !== null && issue.status !== "open";
}

/** The questions of the step "Decisions". */
export function decisionsOf(issues: Issue[]): Issue[] {
  return issues.filter((i) => i.step === "decision");
}

/** Facts a vehicle suggestion is worked out with; while they are only defaults, so is the suggestion. */
const VEHICLE_FACTS = ["access", "depot_distance_km"];

/** The assumed facts (still open "default value" questions) that a suggestion about this site rests on. */
export function restsOnAssumed(issue: Issue, issues: Issue[]): string[] {
  if (issue.rule !== "transport_suggestion" || !issue.location_id) return [];
  return issues
    .filter(
      (i) =>
        i.rule === "default_value_used" &&
        i.status === "open" &&
        VEHICLE_FACTS.includes(i.field ?? "") &&
        Array.isArray(i.evidence.location_ids) &&
        i.evidence.location_ids.includes(issue.location_id),
    )
    .map((i) => i.field as string);
}
