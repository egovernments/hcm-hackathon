// How a campaign's dates moved, and the one-page report about a finished one. Fixed rules, no AI.
import { dayInZone } from "./dates.js";
import { coverOf } from "./insights.js";

export const SETTLED_MS = 3600000; // dates corrected within the hour are one change

/** Each change of dates, oldest first, with the reason given. */
export const movesView = (list, timeZone) => list.map((m) => ({ from: [m.old_start, m.old_end], to: [m.new_start, m.new_end], on: dayInZone(m.at, timeZone), reason: m.reason }));

/** What a finished campaign reached, with the places it missed and who takes them on. */
export const outcomeOf = (rows, campaigns, view) => {
  if (!rows.length) return null;
  const target = rows.reduce((n, r) => n + r.target, 0), reached = rows.reduce((n, r) => n + r.reached, 0);
  return {
    target, reached, percent: Math.round((100 * reached) / target),
    rows: rows.map((r) => { const { district, target, reached, percent, missed } = view(r), c = missed && coverOf(r, campaigns); return { district, target, reached, percent, missed, closed: Boolean(r.closed), cover: c ? { id: c.id, name: c.name, org: c.org, start: c.start, end: c.end } : null }; }),
  };
};
