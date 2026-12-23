// Some medicines are given in rounds that must stay a number of days apart. If one round waits, the rounds after it wait too.
// This only shows what would follow. It never says that a round must wait: the teams decide that.
import { addDays, daysBetween, overlap } from '../dates.js';

const ROUND = /(?:round|cycle|tournée|tour|ronda|rodada|ciclo|awamu ya|राउंड)\s*[-#]?\s*(\d{1,2})\b/iu;

// The same for every round of one campaign when only its name says so ("Malaria medicine Bauchi, round 2"). Null when the name has no round.
export function roundsKey({ name, type, organisation }) {
  const rest = String(name ?? '').replace(ROUND, ' ');
  return rest === String(name ?? '') || !organisation ? null : [organisation, type, rest.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()].join('|');
}

// "SMC cycle 3" is round 3 even when round 2 is not in the calendar. Used only when every round has its own number.
function numbers(names) {
  const said = names.map((n) => Number(ROUND.exec(n ?? '')?.[1]));
  return said.every(Boolean) && new Set(said).size === said.length ? said : names.map((_, i) => i + 1);
}

// rounds: one campaign's rounds as { name, start, end }. days: the other campaign, { start, end }. apart: least days from first day to first day.
// Gives every round that would start later, or null when nothing would change.
export function laterRounds(rounds, days, apart, today) {
  const plan = [...rounds].sort((a, b) => a.start.localeCompare(b.start));
  const number = numbers(plan.map((r) => r.name));
  let before = null;
  let tighter = false;
  const moved = [];
  plan.forEach((r, i) => {
    const length = daysBetween(r.start, r.end);
    let { start } = r;
    if (before && before.start > before.planned) {
      // A team that planned its rounds closer than the usual days keeps its own plan: only the wait is added.
      const own = daysBetween(before.planned, r.start);
      if (own < apart) tighter = true;
      start = [start, addDays(before.start, Math.min(apart, own))].sort().at(-1);
    }
    // A round that has begun is not moved.
    if (r.start > today && overlap(start, addDays(start, length), days.start, days.end)) start = addDays(days.end, 1);
    before = { round: number[i], planned: r.start, plannedEnd: r.end, start, end: addDays(start, length), late: daysBetween(r.start, start) };
    if (before.late > 0) moved.push(before);
  });
  return moved.length ? { apart: tighter ? null : apart, rounds: plan.length, moved, hit: moved[0].round } : null;
}
