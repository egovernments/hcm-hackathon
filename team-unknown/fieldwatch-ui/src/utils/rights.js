// Who may see and change a flag. A flag nobody handled in time is reported, by itself, to the district supervisor
// and the campaign manager. From then on nobody can change it. The engine calls this an escalation and raises the
// flag's level above 1; it still allows more than this, so the dashboard applies the rule.

import { ACTION_FROM, ACTION_ORDER, FINAL_STATUSES, STATUS } from "./constants.js";

const OPEN_LEVEL = 1; // the field supervisor's own; above it the flag was reported

export const isReported = (flag) => flag?.level > OPEN_LEVEL;

/** True for district supervisors and campaign managers: they read the reported flags, and only those. */
export const isReader = (me) => me?.assignments?.length > 0 && me.assignments.every((a) => a.level > OPEN_LEVEL);

/** Whether the user may change the flag. Used where the engine's answer does not say. */
export const mayAct = (flag, me) => !isReported(flag) && !isReader(me) && (flag.canAct ?? true);

export const REPORTED_TEXT = "Nobody handled this flag in time, so it was reported to the district supervisor and the campaign manager. It can be read, but no longer changed.";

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
