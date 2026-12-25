// The same day of an earlier campaign of the same kind in the same place, in one sentence. For the page, files, messages, chat and the writer.
// Both years use one definition: nets given from day 1 to that day / target nets for the whole campaign, facilities with a target only.
// Our campaign expert: the number of days and the number of field users planned decide the daily coverage, so a difference in either is said. It is never called the cause.
const eq = (dimension, value) => ({ dimension, op: "eq", value }), dayName = (n) => `Day ${String(n).padStart(2, "0")}`;
/** The queries. places: the filters for the place only, such as [{ dimension: "lga", op: "eq", value: "Pluaka" }]. day: 1, 2, 3 ... */
export const compareQueries = (campaign, day, places = []) => {
  const then = { kind: "value", measure: "past_coverage_so_far", measures: ["past_target_nets_whole", "past_planned_days", "past_field_users_planned"] };
  return {
    now: { kind: "value", measure: "net_coverage_of_whole_target_so_far", measures: ["target_nets_whole"], filters: [eq("campaign", campaign), eq("campaign_day", dayName(day)), ...places] },
    plan: { kind: "value", measure: "field_users_planned", measures: ["planned_days"], filters: [eq("campaign", campaign), ...places] },
    then: { ...then, filters: [eq("campaign_day", dayName(day)), ...places] },
    // the earlier campaign may have been shorter: its last position, asked without a day
    thenEnd: { ...then, filters: places },
  };
};
const num = (x) => typeof x === "number" && Number.isFinite(x), pc = (x) => `${Math.round(x * 100)}%`, n = (x) => x.toLocaleString("en-GB");
/** The answers to compareQueries, as compareYears wants them: each the one row { value, values }, or undefined. */
export function fromAnswers({ now, plan, then, thenEnd }, { year, thenYear }) {
  const old = num(thenEnd?.value) ? thenEnd : null, days = old?.values?.past_planned_days, at = num(then?.value) ? then : old;
  return { now: num(now?.value) ? { year, coverage: now.value, target: now.values?.target_nets_whole, days: plan?.values?.planned_days, users: plan?.value } : null,
    then: old ? { year: thenYear, coverage: at.value, target: old.values.past_target_nets_whole, days, users: old.values.past_field_users_planned } : null };
}
/** Needed: the whole target / field users planned / planned days. Achieved: what was given so far / field users planned / days so far. */
export const perUserDay = (c, day) => (num(c?.target) && c.users > 0 && c.days > 0 ? { needed: c.target / c.users / c.days, achieved: num(c.coverage) ? (c.coverage * c.target) / c.users / Math.min(day, c.days) : null } : null);
/**
 * now, then: { year, coverage, target, days, users }. days: planned days in this place. users: field users PLANNED there, never those who sent records.
 * then is null when there was no earlier campaign here.
 */
export function compareYears({ place, day, now, then, what = "bed net coverage", madeUp = true }) {
  if (!then || !num(then.coverage)) return { known: false, sentence: `There is no earlier campaign for ${place} to compare with.` };
  if (!now || !num(now.coverage)) return { known: false, sentence: `There are no figures for ${place} on day ${day} yet, so it can't be compared.` };
  const a = pc(then.coverage), b = pc(now.coverage), out = [], differs = { target: false, days: false, users: false };
  if (num(then.days) && day > then.days) out.push(`By day ${day}, ${what} in ${place} had reached ${b} in ${now.year}. In ${then.year} the campaign had already ended, after ${then.days} days, at ${a}.`);
  else out.push(a === b ? `By day ${day}, ${what} in ${place} had reached ${a} in both ${then.year} and ${now.year}.` : `By day ${day}, ${what} in ${place} had reached ${a} in ${then.year} and ${b} in ${now.year}.`);
  const bits = [];
  if (num(now.users) && num(then.users) && now.users !== then.users) { differs.users = true; bits.push(`${n(now.users)} field users assigned instead of ${n(then.users)}`); }
  if (num(now.days) && num(then.days) && now.days !== then.days) { differs.days = true; bits.push(`${now.days} days instead of ${then.days}`); }
  if (num(now.target) && num(then.target) && then.target > 0 && Math.abs(now.target / then.target - 1) >= 0.01) { differs.target = true; bits.push(`a target of ${n(now.target)} instead of ${n(then.target)}`); }
  if (bits.length) out.push(`In ${now.year} there ${differs.users || differs.days ? "were" : "was"} ${bits.length > 1 ? `${bits.slice(0, -1).join(", ")}, and ${bits.at(-1)}` : bits[0]}.`);
  if (madeUp) out.push(`The ${then.year} figures are made up for this demo.`);
  return { known: true, sentence: out.join(" "), differs };
}
