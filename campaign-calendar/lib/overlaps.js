import { addDays, daysBetween, readableRange } from "./dates.js";
import { apartReason, combineReason } from "./categories.js";

const max = (a, b) => (a > b ? a : b);
const min = (a, b) => (a < b ? a : b);

/** Days between two campaigns: 0 when they share a day, otherwise the clear days plus one. */
export const gapBetween = (a, b) => Math.max(0, daysBetween(min(a.end, b.end), max(a.start, b.start)));

export const explain = (a, b, gap) => {
  const when = gap === 0 ? `Both run ${readableRange(max(a.start, b.start), min(a.end, b.end))}` : `They run ${gap} day${gap === 1 ? "" : "s"} apart`;
  if (a.category === b.category) return { type: "clash", reason: `${when} and deliver the same thing (${a.category}), so people could be reached twice.` };
  const apart = apartReason(a.category, b.category);
  if (apart) return { type: "clash", reason: `${when}. ${apart}. Ask a health expert first.` };
  const why = combineReason(a.category, b.category);
  if (why) return { type: "combine", reason: `${when}; ${why}. Consider merging them.` };
  return { type: "clash", reason: `${when} and may compete for the same health workers and households.` };
};

/** Every pair of live campaigns that meet in a district within the window, with all shared districts. */
export const findOverlaps = (campaigns, windowDays) => {
  const live = campaigns.filter((c) => c.status !== "cancelled" && c.districts.length).sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
  const found = [];
  live.forEach((a, i) => {
    const inA = new Set(a.districts);
    for (let j = i + 1; j < live.length; j++) {
      const b = live[j];
      if (b.start > addDays(a.end, windowDays)) break; // sorted by start: nothing later can match
      const districts = b.districts.filter((d) => inA.has(d));
      if (!districts.length) continue;
      const gap = gapBetween(a, b);
      found.push({ key: [a.id, b.id].sort().join("|"), a, b, districts, gap, start: b.start, end: max(a.end, b.end), ...explain(a, b, gap) });
    }
  });
  return found;
};

/** Campaigns that one draft would overlap. Compares only the draft, so it stays quick on a full calendar. */
export const overlapsWith = (draft, campaigns, windowDays) => {
  const wanted = new Set(draft.districts);
  return campaigns.filter((c) => c.id !== draft.id && c.status !== "cancelled").flatMap((other) => {
    const districts = other.districts.filter((d) => wanted.has(d));
    const gap = gapBetween(draft, other);
    return districts.length && gap <= windowDays ? [{ other, districts, gap, ...explain(draft, other, gap) }] : [];
  });
};

/** The nearest dates, of the same length, on which a draft would overlap nothing. */
export const suggestClearDates = (draft, campaigns, windowDays, earliest, limit = 90) => {
  const length = daysBetween(draft.start, draft.end);
  const wanted = new Set(draft.districts);
  const nearby = campaigns.filter((c) => c.id !== draft.id && c.status !== "cancelled" && c.districts.some((d) => wanted.has(d)));
  for (let n = 1; n <= limit; n++) {
    for (const start of [addDays(draft.start, -n), addDays(draft.start, n)]) {
      const dates = { start, end: addDays(start, length) };
      if (start >= earliest && nearby.every((c) => gapBetween(dates, c) > windowDays)) return dates;
    }
  }
  return null;
};
