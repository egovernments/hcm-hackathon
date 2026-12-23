// What usually helps with each kind of problem. Fixed text, not AI. Not every problem is a training need, so each one says what
// kind of action it is.
export type ActionKind = "Training" | "Equipment" | "Supervision" | "Planning";
export interface Suggested {
  kind: ActionKind;
  text: string;
}

const ACTIONS: Record<string, Suggested> = {
  RATE: {
    kind: "Training",
    text: "Train workers to record each delivery during the visit, not many together afterwards.",
  },
  DUPLICATE_BENEFICIARY: {
    kind: "Training",
    text: "Train workers to search for the person before recording, and to check for a mark or card from an earlier visit.",
  },
  ODD_HOURS: {
    kind: "Supervision",
    text: "Ask teams whether they work early or late, or enter records after the day. Check the phone clocks too.",
  },
  GEOFENCE: {
    kind: "Planning",
    text: "Go over the area maps with the team, and check whether the borders match the communities they serve.",
  },
  COVERAGE_GAP: {
    kind: "Planning",
    text: "Look at workload and travel. Move support to the workers who are behind before the campaign ends.",
  },
  LOAD_MISMATCH: {
    kind: "Supervision",
    text: "Count stock with the worker at the end of each day, and show how to record returns and losses.",
  },
  DOWN_SYNC: {
    kind: "Equipment",
    text: "Check phones, batteries and coverage first. Then remind workers to sync when they have a signal.",
  },
};
export const suggested = (rule: string): Suggested | null => ACTIONS[rule] ?? null;

/** Colour of the tag for each kind of action. */
export const TONE: Record<ActionKind, "violet" | "blue" | "amber" | "green"> = {
  Training: "violet",
  Equipment: "amber",
  Supervision: "blue",
  Planning: "green",
};
