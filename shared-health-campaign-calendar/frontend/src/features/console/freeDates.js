/**
 * The nearest days on which a campaign meets no other: the same length, before and after the days it has now. The
 * calendar's own check (POST /v1/clash/_check, nothing saved) decides every day; here it is only asked day by day.
 */
import { isoOf, toDay } from "../calendar-view/dates";
import { dayMs, isoDay } from "./addCampaign";

/** How far from the chosen days to look, and how many days are asked for at once. */
const FAR = 60;
const AT_ONCE = 5;

/** Days a campaign still shares with the ones found: no start before their end (or after their start) can be free. */
const jump = (results, dir) => {
  const edges = results
    .filter((r) => (r.match?.sharedDays ?? 0) > 0)
    .map((r) => toDay(dir > 0 ? r.otherCampaign?.endDate : r.otherCampaign?.startDate))
    .filter((d) => d !== null);
  if (!edges.length) return null;
  return dir > 0 ? Math.max(...edges) + 1 : Math.min(...edges) - 1;
};

/**
 * check(start, end), dates as YYYY-MM-DD, gives the overlaps on those days. start, end: the days it has now, with
 * `results` found on them. Nothing on or before `today` is offered. Gives { before, after }: { start, end } or null.
 */
export const findFreeDates = async ({ check, start, end, results, today }) => {
  const from = isoDay(start);
  const length = isoDay(end) - from;
  const first = isoDay(today) + 1;
  const look = async (dir) => {
    const fits = (s) => (dir > 0 ? s <= from + FAR : s >= Math.max(first, from - FAR));
    // The first or last day is moved past the campaigns it shares days with.
    const past = (found, s) => {
      const edge = jump(found, dir);
      return edge === null ? s + dir : dir > 0 ? Math.max(edge, s + 1) : Math.min(edge - length, s - 1);
    };
    let at = past(results, from);
    while (fits(at)) {
      const days = Array.from({ length: AT_ONCE }, (_, i) => at + i * dir).filter(fits);
      const found = await Promise.all(days.map((s) => check(isoOf(s), isoOf(s + length))));
      const free = found.findIndex((list) => !list.length);
      if (free >= 0) return { start: isoOf(days[free]), end: isoOf(days[free] + length) };
      at = past(found[found.length - 1], days[days.length - 1]);
    }
    return null;
  };
  const [before, after] = await Promise.all([look(-1), look(1)]);
  return { before, after };
};

/** The draft on other days: its events move with it. */
export const moveTo = (d, { start, end }) => {
  const by = isoDay(start) - isoDay(d.start);
  const moved = (iso) => (iso ? new Date(dayMs(iso) + by * 86400000).toISOString().slice(0, 10) : iso);
  return { ...d, start, end, events: d.events.map((ev) => ({ ...ev, start: moved(ev.start), end: moved(ev.end) })) };
};
