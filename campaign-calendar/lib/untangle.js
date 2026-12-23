import { addDays, daysBetween } from "./dates.js";
import { findOverlaps, overlapsWith } from "./overlaps.js";

const MAX_MOVES = 10, MAX_DAYS = 60;
const keyOf = (a, b) => [a, b].sort().join("|");

const clashesWith = (c, { campaigns, windowDays, settled }) => overlapsWith(c, campaigns, windowDays).filter((o) => o.type === "clash" && !settled.has(keyOf(c.id, o.other.id)));
/** The nearest dates, up to 60 days away, on which a campaign would clash with nothing. */
export const nearestFree = (c, context) => {
  const length = daysBetween(c.start, c.end);
  for (let n = 1; n <= MAX_DAYS; n++) for (const start of [addDays(c.start, n), addDays(c.start, -n)]) {
    const moved = { ...c, start, end: addDays(start, length) };
    if (start > context.today && !clashesWith(moved, context).length) return { moved, days: n };
  }
  return null;
};

/**
 * Suggests the fewest date changes that settle a month's open clashes. It only suggests: people move campaigns.
 * One step at a time, it takes the move that settles most clashes, and on a tie prefers dates that are not
 * confirmed yet, then partners over HCM, then the shortest move. A new date never clashes with anything.
 *   settled  keys of pairs that people have already dealt with, so they do not count
 *   fixed    ids of campaigns that must stay, for example because of a joint round
 */
export const untangle = (all, { month, today, windowDays, settled = new Set(), fixed = new Set(), district = "" }) => {
  let campaigns = all.filter((c) => c.status !== "cancelled" && c.end >= today);
  const monthOf = (o) => (o.start < today ? today : o.start).slice(0, 7);
  const isClash = (o) => o.type === "clash" && !settled.has(o.key);
  const clashes = () => findOverlaps(campaigns, windowDays).filter(isClash);
  const inScope = (o) => monthOf(o) === month && (!district || o.districts.includes(district));
  const before = clashes().filter(inScope), scope = new Set(before.map((o) => o.key));
  const clashesOf = (c) => clashesWith(c, { campaigns, windowDays, settled });
  const canMove = (c) => c.start > today && ["planned", "confirmed"].includes(c.status) && !fixed.has(c.id);

  const moves = [], done = new Set();
  while (moves.length < MAX_MOVES) {
    const open = clashes().filter((o) => scope.has(o.key));
    if (!open.length) break;
    const candidates = [...new Map(open.flatMap((o) => [o.a, o.b]).filter((c) => canMove(c) && !done.has(c.id)).map((c) => [c.id, c])).values()];
    const best = candidates.map((c) => ({ c, settles: clashesOf(c), free: nearestFree(c, { campaigns, today, windowDays, settled }) })).filter((x) => x.free)
      .sort((x, y) => y.settles.length - x.settles.length || (x.c.status === "confirmed") - (y.c.status === "confirmed") || (x.c.source === "HCM" || Boolean(x.c.inHcm)) - (y.c.source === "HCM" || Boolean(y.c.inHcm)) || x.free.days - y.free.days || x.c.id.localeCompare(y.c.id))[0];
    if (!best) break;
    const { moved } = best.free;
    done.add(moved.id);
    campaigns = campaigns.map((c) => (c.id === moved.id ? moved : c));
    moves.push({ id: moved.id, start: moved.start, end: moved.end, days: daysBetween(best.c.start, moved.start), settles: best.settles.map((o) => o.other.id) });
  }
  const left = clashes().filter((o) => scope.has(o.key));
  return { month, before: before.length, after: left.length, moves, left: left.map((o) => o.key) };
};

/** Months, from this one on, in which clashes are still open. */
export const tangledMonths = (overlaps, today) => [...new Set(overlaps.filter((o) => o.type === "clash" && !o.settled && o.end >= today).map((o) => (o.start < today ? today : o.start).slice(0, 7)))].sort();
