// Month grid and bar stacking. The same rules as the calendar screen inside HCM (utils/campaignCalendar.js).
export const addDays = (day, n) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
export const addMonths = (month, n) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
};
export const startOfWeek = (day) => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
export const monthWeeks = (month) => {
  const last = addDays(`${addMonths(month, 1)}-01`, -1);
  const weeks = [];
  for (let start = startOfWeek(`${month}-01`); start <= last; start = addDays(start, 7)) weeks.push(Array.from({ length: 7 }, (_, i) => addDays(start, i)));
  return weeks;
};
export const inRange = (campaigns, start, end) => campaigns.filter((c) => c.start <= end && c.end >= start);
/**
 * Places a week's campaigns in rows. Those that need attention (`first`) come before the others and cancelled
 * ones last, so "+n more" hides what matters least.
 */
export const layoutWeek = (campaigns, week, maxLanes, first = () => false) => {
  const taken = [], bars = [], hidden = week.map(() => 0);
  inRange(campaigns, week[0], week[6]).sort((a, b) => (a.status === "cancelled") - (b.status === "cancelled") || first(b) - first(a) || a.start.localeCompare(b.start) || b.end.localeCompare(a.end) || a.id.localeCompare(b.id)).forEach((campaign) => {
    const from = campaign.start < week[0] ? 0 : week.indexOf(campaign.start);
    const to = campaign.end > week[6] ? 6 : week.indexOf(campaign.end);
    const days = week.map((_, i) => i).slice(from, to + 1);
    let lane = taken.findIndex((row) => days.every((i) => !row.has(i)));
    if (lane === -1) lane = taken.push(new Set()) - 1;
    days.forEach((i) => taken[lane].add(i));
    if (lane >= maxLanes) days.forEach((i) => hidden[i]++);
    else bars.push({ campaign, lane, from, span: to - from + 1 });
  });
  return { bars, hidden };
};
/**
 * Stretches in which a district gets no free week: at least `least` campaigns, each starting within `rest` days
 * of the end of everything before it, for four weeks or more in all.
 */
export const busyStretches = (campaigns, { least = 3, rest = 7, days = 28 } = {}) => {
  const runs = [];
  [...campaigns].filter((c) => c.status !== "cancelled").sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id)).forEach((c) => {
    const run = runs.at(-1);
    if (run && c.start <= addDays(run.end, rest)) { run.campaigns.push(c); if (c.end > run.end) run.end = c.end; } else runs.push({ start: c.start, end: c.end, campaigns: [c] });
  });
  return runs.filter((r) => r.campaigns.length >= least && r.end >= addDays(r.start, days - 1));
};
