// Who may see and change a flag. A flag nobody handled in time is reported, by itself, to the district supervisor
// and the campaign manager. From then on nobody can change it. The engine calls this an escalation and raises the
// flag's level above 1; it still allows more than this, so the dashboard applies the rule.

import { ACTION_FROM, ACTION_ORDER, FINAL_STATUSES, STATUS } from "./constants.js";
import { formatDuration, minutesBetween } from "./format.js";

const OPEN_LEVEL = 1; // the field supervisor's own; above it the flag was reported

export const isReported = (flag) => flag?.level > OPEN_LEVEL;

/** True for district supervisors and campaign managers: they read the reported flags, and only those. */
export const isReader = (me) => me?.assignments?.length > 0 && me.assignments.every((a) => a.level > OPEN_LEVEL);

/** Whether the user may change the flag. Used where the engine's answer does not say. */
export const mayAct = (flag, me) => !isReported(flag) && !isReader(me) && (flag.canAct ?? true);

export const REPORTED_TEXT = "Nobody handled this flag in time, so it was reported to the district supervisor and the campaign manager. It can be read, but no longer changed.";

/**
 * The time limit a reported flag missed: { review, text, dueAt }. The engine reports a flag when its limit passes and
 * then restarts the review limit, so ackDueAt is no longer the missed one: the time of the report is.
 */
export function missedLimit(flag) {
  const trail = flag.trail || [];
  const at = trail.findIndex((t) => t.action === "ESCALATED");
  if (at < 0) return { review: false, text: "The flag was not handled in time.", dueAt: null };
  return trail.slice(0, at).some((t) => t.action === "START_REVIEW")
    ? { review: false, text: "The flag was not closed in time.", dueAt: flag.closeDueAt ?? trail[at].at }
    : { review: true, text: "The review was not started in time.", dueAt: trail[at].at };
}

/**
 * How late the field supervisor is on a reported flag: "Review not started, 2 h 15 min late". It counts from the
 * missed limit to `now` (campaign time), or to the step itself when the engine let someone take it afterwards.
 * Null when the limit or the time is not known.
 */
export function lateness(flag, now) {
  const { review, dueAt } = missedLimit(flag);
  if (!dueAt) return null;
  const after = flag.trail.slice(flag.trail.findIndex((t) => t.action === "ESCALATED") + 1);
  const step = after.find((t) => (review ? ["START_REVIEW", "DISMISS"] : ["CLOSE", "DISMISS"]).includes(t.action));
  const until = step?.at ?? now;
  const minutes = until ? minutesBetween(dueAt, until) : 0;
  if (minutes < 1) return null;
  const what = !step ? (review ? "Review not started" : "Not closed") : step.action === "DISMISS" ? "Dismissed" : review ? "Review started" : "Closed";
  return `${what}, ${formatDuration(minutes)} late`;
}

/** A flag as this user may use it: no steps once it was reported. The engine reports in steps; the first one counts. */
export function withRights(flag, me) {
  if (!flag) return flag;
  const first = flag.trail?.findIndex((t) => t.action === "ESCALATED");
  const trail = flag.trail?.filter((t, i) => t.action !== "ESCALATED" || i === first);
  if (isReported(flag)) return { ...flag, trail, canAct: false, allowedActions: [], readOnlyReason: FINAL_STATUSES.includes(flag.status) ? null : REPORTED_TEXT };
  return isReader(me) ? { ...flag, canAct: false, allowedActions: [] } : flag;
}

/** A group without its reported flags' steps. `known` are its flags with their level, which the group itself does not give. */
export function groupWithRights(group, known) {
  const reported = new Set(known.filter(isReported).map((f) => f.id));
  if (!reported.size) return group;
  const flags = group.flags.map((f) => (reported.has(f.id) ? { ...f, canAct: false, reported: true } : f));
  // The steps of the earliest status among the flags that are left, as the engine picks them.
  const left = new Set(flags.filter((f) => f.canAct).map((f) => f.status));
  const status = Object.keys(STATUS).find((s) => left.has(s));
  return { ...group, flags, canAct: left.size > 0, ...(status ? { status } : {}), allowedActions: status ? ACTION_ORDER.filter((a) => ACTION_FROM[a].includes(status)) : [] };
}
