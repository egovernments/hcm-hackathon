// Who may change a flag. The engine lets the levels below keep their rights after an escalation;
// the dashboard does not: an escalated flag belongs to the level it was sent to.

import { ACTION_FROM, ACTION_ORDER, LEVELS, FINAL_STATUSES, STATUS } from "./constants.js";

/** Flags go up to this level at most, so an account above it (level 4, the country) shares the flags that got there. */
const TOP_LEVEL = Math.max(...Object.keys(LEVELS).map(Number));

const levelsOf = (flag, me) => (me?.assignments || []).filter((a) => flag.areaPath?.startsWith(a.areaPath)).map((a) => Math.min(a.level, TOP_LEVEL));

/** True when the flag was escalated past the user: they had it, and a higher level has it now. */
export function isPassedOn(flag, me) {
  const mine = levelsOf(flag, me);
  return !mine.includes(flag.level) && mine.some((level) => level < flag.level);
}

/** Whether the user may change the flag: only at the level it is at now. Used where the answer does not say. */
export const mayAct = (flag, me) => !isPassedOn(flag, me) && (flag.canAct ?? (!me?.assignments || levelsOf(flag, me).some((level) => level <= flag.level)));

export const passedOnText = (level) => `Escalated to the ${LEVELS[level].toLowerCase()}. You can read it, but no longer change it.`;

/** A flag as this user may use it: no steps once it was escalated past them. */
export const withRights = (flag, me) =>
  flag && !FINAL_STATUSES.includes(flag.status) && isPassedOn(flag, me)
    ? { ...flag, canAct: false, allowedActions: [], passedOn: true, readOnlyReason: passedOnText(flag.level) }
    : flag;

/** A group with its flags, the same way. `known` are its flags with their level and area, which the group itself does not give. */
export function groupWithRights(group, known, me) {
  const passed = new Set(known.filter((f) => isPassedOn(f, me)).map((f) => f.id));
  if (!passed.size) return group;
  const flags = group.flags.map((f) => (passed.has(f.id) ? { ...f, canAct: false, passedOn: !FINAL_STATUSES.includes(f.status) } : f));
  // The steps of the earliest status among the flags that are left, as the engine picks them.
  const left = new Set(flags.filter((f) => f.canAct).map((f) => f.status));
  const status = Object.keys(STATUS).find((s) => left.has(s));
  return { ...group, flags, canAct: left.size > 0, ...(status ? { status } : {}), allowedActions: status ? ACTION_ORDER.filter((a) => ACTION_FROM[a].includes(status)) : [] };
}
