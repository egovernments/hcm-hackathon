// "Can I run this here on these days?" The calendar's own check has the last word. Its rule is worked out here only to choose
// which other days are worth asking about, because asking for every day of half a year would take too long.
import { addDays, daysBetween, overlap } from '../dates.js';

const LOOK_DAYS = 180;
const MOST_CHECKS = 4;
const WEIGHTS = { place: 40, dates: 30, type: 30 };

// plan: { from, to, keys: Set of places }. c: a campaign with its own days and places. The same sum as the calendar's:
// the shared places are measured against the smaller of the two, so one district inside a whole state gets all the place points.
export function scoreOf(plan, c, sameType, windowDays = 14) {
  const theirs = new Set(c.areas.map((a) => a.placeKey));
  const both = [...plan.keys].filter((k) => theirs.has(k)).length;
  if (!both) return 0;
  const days = overlap(plan.from, plan.to, c.start, c.end)?.days ?? 0;
  const gap = days ? 0 : daysBetween(plan.to < c.start ? plan.to : c.end, plan.to < c.start ? c.start : plan.from);
  if (!days && gap > windowDays) return 0;
  const inAll = daysBetween(plan.from, plan.to) + 1 + daysBetween(c.start, c.end) + 1 - days;
  return (WEIGHTS.place * both) / Math.min(plan.keys.size, theirs.size) + (days ? (WEIGHTS.dates * days) / inAll : Math.max(1, windowDays + 1 - gap) * (WEIGHTS.dates / 30)) + (sameType ? WEIGHTS.type : 0);
}

// ask(from, to): the calendar's own check. Gives { rules, results } or throws.
export function createPlanner({ ask, campaigns, keys, inPlace, isSameType, today }) {
  let rules = { windowDays: 14, flagFrom: 60 };
  const full = async (from, to) => { const r = await ask(from, to); rules = { windowDays: r.windowDays, flagFrom: r.flagFrom }; return r; };
  const check = async (from, to) => (await full(from, to)).results;
  const near = campaigns.filter((c) => c.areas.some((a) => keys.has(a.placeKey)));
  // Free by both counts: nobody is there on those days, and the calendar's rule finds no overlap.
  const looksFree = (from, to) => near.every((c) => scoreOf({ from, to, keys }, c, isSameType(c), rules.windowDays) < rules.flagFrom && !c.areas.some((a) => inPlace(a) && overlap(from, to, a.start, a.end)));
  return {
    check,
    full,
    async nearest(from, days, direction) {
      let asked = 0;
      for (let i = 1; i <= LOOK_DAYS && asked < MOST_CHECKS; i += 1) {
        const start = addDays(from, i * direction);
        if (start <= today) return null;
        const end = addDays(start, days - 1);
        if (!looksFree(start, end)) continue;
        asked += 1;
        if (!(await check(start, end)).length) return { start, end };
      }
      return null;
    },
    // Stretches of days in which a campaign of this length can start, each end asked for before it is said.
    async stretches(from, to, days, most = 3) {
      const found = [];
      let open = null;
      for (let start = from; found.length < most; start = addDays(start, 1)) {
        const end = addDays(start, days - 1);
        const free = end <= to && looksFree(start, end);
        if (free) open = { first: open?.first ?? start, last: start };
        else if (open) { found.push(open); open = null; }
        if (end > to) break;
      }
      // The sum here and the calendar can differ by a day at an edge, so an edge that is refused moves in by up to three days.
      const settle = async (day, stop, step) => { for (let i = 0; i <= 3; i += 1) { const s = addDays(day, i * step); if (step > 0 ? s > stop : s < stop) return null; if (!(await check(s, addDays(s, days - 1))).length) return s; } return null; };
      const sure = await Promise.all(found.map(async ({ first, last }) => {
        const a = await settle(first, last, 1);
        const b = a && (a === last ? a : await settle(last, a, -1));
        return a && b && { start: a, end: addDays(b, days - 1), days: daysBetween(a, b) + days };
      }));
      return sure.filter(Boolean);
    },
  };
}
