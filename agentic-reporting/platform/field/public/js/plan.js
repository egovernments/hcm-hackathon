// The evening's plan for tomorrow. The same planner in every case; the cases differ only in which records it can see (round.js).
import { hoursOf } from "./team.js";

const LEAST = 2; // workers who always stay with their own team

/**
 * seen[t]: what the records show for team t: { days: [{ visits, workers, flat } | null], outs: [home], short, silent }. null: that day isn't known yet.
 * `newFirst`: helpers first go where families have never been visited; only who is left over stays or goes for second visits. Without it both count the same.
 * Gives { refill: [t], ask: [t], back: Map(t → homes), workers: [n], helpers: [n] }. Nobody is added: a helper is missing in the team they come from.
 */
export function makePlan(world, v, seen, daysLeft, { newFirst = true } = {}) {
  const teams = world.teams, refill = [], ask = [], back = new Map();
  const wanted = teams.map((t, i) => {
    const s = seen[i], { start, stop } = hoursOf(t.far, v), pace = Math.max(0, stop - start) / v.visit; // visits of one worker in a day
    if (s.short) refill.push(i);
    if (s.silent) ask.push(i);
    if (s.outs.length) back.set(i, s.outs);
    // Days that aren't known yet count as usual days; for phones that sent nothing, the others in the team stand in.
    const done = s.days.reduce((n, d) => n + (d === null ? t.workers * pace : d.workers && d.flat < d.workers ? (d.visits * d.workers) / (d.workers - d.flat) : d.workers ? d.workers * pace : 0), 0);
    const left = Math.max(0, t.homes.length - done), people = (visits) => (pace > 0 ? Math.ceil(visits / (pace * daysLeft) - 1e-9) : t.workers);
    return { fresh: people(left), all: people(left + s.outs.length) };
  });
  const workers = teams.map((t) => t.workers), helpers = teams.map(() => 0);
  const move = (want) => {
    const lacking = teams.map((_, i) => [workers[i] < teams[i].workers ? 0 : want[i] - workers[i], i]).filter(([n]) => n > 0).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
    const free = teams.map((_, i) => [helpers[i] ? 0 : workers[i] - Math.max(want[i], LEAST), i]).filter(([n]) => n > 0).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
    for (const need of lacking) for (const give of free) { const n = Math.min(need[0], give[0]); need[0] -= n; give[0] -= n; workers[need[1]] += n; helpers[need[1]] += n; workers[give[1]] -= n; }
  };
  if (newFirst) move(wanted.map((w) => w.fresh));
  move(wanted.map((w) => w.all));
  return { refill, ask, back, workers, helpers };
}
