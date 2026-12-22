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
/** Cancelled campaigns are placed last, so they never push a live one into "+n more". */
export const layoutWeek = (campaigns, week, maxLanes) => {
  const laneEnds = [], bars = [], hidden = week.map(() => 0);
  inRange(campaigns, week[0], week[6]).sort((a, b) => (a.status === "cancelled") - (b.status === "cancelled") || a.start.localeCompare(b.start) || b.end.localeCompare(a.end) || a.id.localeCompare(b.id)).forEach((campaign) => {
    const from = campaign.start < week[0] ? 0 : week.indexOf(campaign.start);
    const to = campaign.end > week[6] ? 6 : week.indexOf(campaign.end);
    let lane = laneEnds.findIndex((end) => end < from);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = to;
    if (lane >= maxLanes) for (let i = from; i <= to; i++) hidden[i]++;
    else bars.push({ campaign, lane, from, span: to - from + 1 });
  });
  return { bars, hidden };
};
