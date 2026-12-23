/**
 * Saved overlaps between campaigns (campaign-calendar-service "clashes"), as the calendar shows them:
 * for each campaign, the other campaigns planned in the same area on the same days, or close to them.
 */
import { toDay } from "./dates";

/** Overlaps that still matter: closed and ended ones are left out. */
export const OPEN_STATUSES = Object.freeze(["OPEN", "CONFIRMED_CLASH", "COMBINE_PROPOSED", "COMBINED"]);

const sideOf = (clash, i) => {
  const c = clash?.campaigns?.[i];
  const s = toDay(c?.startDate);
  const e = toDay(c?.endDate);
  return c?.id && s !== null && e !== null ? { id: c.id, name: c.campaignName || c.campaignNumber || c.id, organisation: c.organisationName || "", s, e } : null;
};

/**
 * One saved overlap with its two campaigns, or null when it is closed or incomplete. Days are counted from the two
 * campaigns' dates, so they always agree with the dates on screen. from/to are null when the dates do not meet.
 */
export const mapOverlap = (clash) => {
  if (!OPEN_STATUSES.includes(clash?.status)) return null;
  const a = sideOf(clash, 0);
  const b = sideOf(clash, 1);
  if (!a || !b) return null;
  const from = Math.max(a.s, b.s);
  const to = Math.min(a.e, b.e);
  const meet = from <= to;
  return {
    id: clash.id,
    status: clash.status,
    strong: clash.strength === "STRONG",
    score: clash.matchScore ?? null,
    from: meet ? from : null,
    to: meet ? to : null,
    days: meet ? to - from + 1 : 0,
    gap: meet ? 0 : from - to,
    sides: [a, b],
  };
};

/** Campaign id → its overlaps, each with the other campaign; strongest first. */
export const overlapsById = (clashes = []) => {
  const byId = new Map();
  clashes
    .map(mapOverlap)
    .filter(Boolean)
    .forEach(({ sides: [a, b], ...rest }) => {
      byId.set(a.id, [...(byId.get(a.id) || []), { ...rest, other: b }]);
      byId.set(b.id, [...(byId.get(b.id) || []), { ...rest, other: a }]);
    });
  byId.forEach((list) => list.sort((x, y) => (y.score ?? 0) - (x.score ?? 0) || x.other.s - y.other.s));
  return byId;
};

/** How many campaigns this one shares days with. Those only close in time are not counted. */
export const sharedDaysCount = (c) => (c.overlaps || []).filter((o) => o.days > 0).length;
