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
 * ones last, so "+n more" hides what matters least. `before` holds the rows of the week above (id to row): a
 * campaign that goes on keeps its row, so that the eye can follow it down the page.
 */
export const layoutWeek = (campaigns, week, maxLanes, first = () => false, before = new Map()) => {
  const taken = [], bars = [], hidden = week.map(() => 0), here = inRange(campaigns, week[0], week[6]);
  const row = (c) => (c.start < week[0] && before.get(c.id) < Math.min(here.length, maxLanes) ? before.get(c.id) : -1);
  here.sort((a, b) => (row(b) >= 0) - (row(a) >= 0) || (a.status === "cancelled") - (b.status === "cancelled") || first(b) - first(a) || a.start.localeCompare(b.start) || b.end.localeCompare(a.end) || a.id.localeCompare(b.id)).forEach((campaign) => {
    const from = campaign.start < week[0] ? 0 : week.indexOf(campaign.start);
    const to = campaign.end > week[6] ? 6 : week.indexOf(campaign.end);
    const days = week.map((_, i) => i).slice(from, to + 1);
    let lane = row(campaign);
    if (lane === -1) lane = taken.findIndex((used) => days.every((i) => !used.has(i)));
    if (lane === -1) lane = taken.length;
    while (taken.length <= lane) taken.push(new Set());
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

/** Taken off the top and off the bottom of the slimmest bar inside a merged bar, in % of the height. The bars between the first and the slimmest share it evenly. */
const SLIMMEST = 23;

/**
 * How campaigns in one merged bar lie in it during the days from first to last: the one that starts first fills the
 * height, and each other one is a slimmer bar inside it, on its own days. Returns [{campaign, from, span, depth, label}],
 * in the order to draw. `label` is the longest stretch that no slimmer bar covers, where the name can be read, or null.
 */
export const nestParts = (campaigns, first, last) => {
  const day = (d) => Math.round((Date.parse(d) - Date.parse(first)) / 86400000), end = day(last);
  const all = [...campaigns].sort((a, b) => a.start.localeCompare(b.start) || b.end.localeCompare(a.end) || a.id.localeCompare(b.id)).map((campaign) => ({ campaign, a: day(campaign.start), b: day(campaign.end) }));
  all.forEach((p, i) => { p.depth = i && 1 + Math.max(0, ...all.slice(1, i).filter((q) => q.b >= p.a && q.a <= p.b).map((q) => q.depth)); });
  const deepest = Math.max(0, ...all.map((p) => p.depth)); // over the whole bar, so the heights stay the same from week to week
  return all.filter((p) => p.b >= 0 && p.a <= end).sort((p, q) => p.depth - q.depth || p.a - q.a).map((p) => {
    const from = Math.max(0, p.a), to = Math.min(end, p.b), over = all.filter((q) => q.depth > p.depth);
    let label = null, run = null;
    for (let d = from; d <= to; d++) {
      if (over.some((q) => q.a <= d && q.b >= d)) { run = null; continue; }
      run = run ? { from: run.from, span: run.span + 1 } : { from: d, span: 1 };
      if (!label || run.span > label.span) label = run;
    }
    return { campaign: p.campaign, from, span: to - from + 1, depth: p.depth, inset: deepest && (SLIMMEST * p.depth) / deepest, label };
  });
};

/**
 * Shares the height left for the month equally: every week is as tall as the others, however many campaigns it has. What does not fit is counted as "+3 more".
 * Bars are `most` high, or a little lower, down to `least`, if one more then fits. A week always shows at least one.
 */
export const equalWeeks = (weeks, all, dates, least, most) => {
  const height = Math.max(Math.floor(all / weeks), Math.ceil(dates + least)), lanes = Math.max(1, Math.floor((height - dates) / least));
  const full = Math.floor((height - dates) / most), extra = lanes > full; // lower bars only for one more, not for many
  return { height, lanes: extra ? full + 1 : full, bar: extra ? (height - dates) / (full + 1) : most };
};
