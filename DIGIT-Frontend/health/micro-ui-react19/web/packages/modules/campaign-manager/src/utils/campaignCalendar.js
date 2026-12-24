/**
 * Date and layout rules for the shared campaign calendar. Pure functions, no React and no Digit
 * globals, so they can be tested with `node --test`.
 *
 * Days are handled as "YYYY-MM-DD" keys. They compare correctly as strings and avoid daylight
 * saving problems when adding days.
 */

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAYS_IN_WEEK = 7;

const pad = (n) => String(n).padStart(2, "0");

/** Local calendar day of an epoch, matching how the other campaign screens show dates. */
export const toDayKey = (epoch) => {
  if (epoch === null || epoch === undefined || epoch === "") return null;
  const date = new Date(Number(epoch));
  if (Number.isNaN(date.getTime())) return null;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

export const addDays = (dayKey, days) => {
  const [year, month, day] = dayKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
};

/** True only for real days: 2027-02-30 has the right shape but is rejected. */
export const isDayKey = (value) => {
  if (typeof value !== "string" || !DAY_KEY.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

export const isMonthKey = (value) => typeof value === "string" && MONTH_KEY.test(value);

export const addMonths = (monthKey, months) => {
  const [year, month] = monthKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 + months, 1)).toISOString().slice(0, 7);
};

/** Local Date at midnight, for formatting a day key for display. */
export const dayKeyToDate = (dayKey) => {
  const [year, month, day] = dayKey.split("-").map(Number);
  return new Date(year, month - 1, day);
};

/** Weeks (Monday first) that cover the month, including the days that spill over at each end. */
export const buildMonthWeeks = (monthKey) => {
  const first = `${monthKey}-01`;
  const last = addDays(`${addMonths(monthKey, 1)}-01`, -1);
  const mondayOffset = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % DAYS_IN_WEEK;
  const weeks = [];
  for (let start = addDays(first, -mondayOffset); start <= last; start = addDays(start, DAYS_IN_WEEK)) {
    weeks.push(Array.from({ length: DAYS_IN_WEEK }, (_, i) => addDays(start, i)));
  }
  return weeks;
};

/**
 * Search filter for every campaign that touches the window.
 *
 * With campaignsIncludeDates the API compares `startDate <= given` and `endDate >= given`, so
 * sending the window END as startDate and the window START as endDate selects overlaps.
 * createdBy is left out on purpose: the calendar is shared, unlike My Campaigns.
 */
export const buildOverlapFilter = (firstDay, lastDay) => ({
  campaignsIncludeDates: true,
  startDate: dayKeyToDate(addDays(lastDay, 1)).getTime() - 1,
  endDate: dayKeyToDate(firstDay).getTime(),
  isOverrideDatesFromProject: true,
});

/** Adds startDay/endDay to each campaign and drops those that cannot be placed on a calendar. */
export const toCalendarCampaigns = (campaigns = []) =>
  campaigns
    .map((campaign) => ({ ...campaign, startDay: toDayKey(campaign?.startDate), endDay: toDayKey(campaign?.endDate) }))
    .filter(({ startDay, endDay }) => startDay && endDay && startDay <= endDay);

export const campaignsInRange = (campaigns, start, end) =>
  campaigns.filter((campaign) => campaign.startDay <= end && campaign.endDay >= start);

const byStartThenLongest = (a, b) =>
  a.startDay.localeCompare(b.startDay) || b.endDay.localeCompare(a.endDay) || String(a.id).localeCompare(String(b.id));

/**
 * Places the campaigns of one week in lanes so that overlapping ones never share a row.
 * Returns the visible bars and, per day, how many campaigns did not fit in `maxLanes`.
 */
export const layoutWeek = (campaigns, week, maxLanes) => {
  const weekStart = week[0];
  const weekEnd = week[week.length - 1];
  const laneEnds = [];
  const bars = [];
  const hiddenByDay = week.map(() => 0);

  [...campaignsInRange(campaigns, weekStart, weekEnd)].sort(byStartThenLongest).forEach((campaign) => {
    const startCol = campaign.startDay < weekStart ? 0 : week.indexOf(campaign.startDay);
    const endCol = campaign.endDay > weekEnd ? week.length - 1 : week.indexOf(campaign.endDay);
    let lane = laneEnds.findIndex((laneEnd) => laneEnd < startCol);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = endCol;

    if (lane >= maxLanes) {
      for (let col = startCol; col <= endCol; col++) hiddenByDay[col]++;
      return;
    }
    bars.push({
      campaign,
      lane,
      startCol,
      span: endCol - startCol + 1,
      continuesBefore: campaign.startDay < weekStart,
      continuesAfter: campaign.endDay > weekEnd,
    });
  });

  return { bars, hiddenByDay };
};

/**
 * Dates to prefill for a new campaign on the selected days, or null when none are possible.
 *
 * project-factory rejects a start date of today or earlier and needs the end to be at least a day
 * later. So the start moves to tomorrow for a campaign that is already running, and a single
 * selected day becomes the shortest valid campaign.
 */
export const resolveNewCampaignDates = (selectedStart, selectedEnd, today) => {
  const tomorrow = addDays(today, 1);
  const startDate = selectedStart > tomorrow ? selectedStart : tomorrow;
  const endDate = selectedStart === selectedEnd ? addDays(selectedEnd, 1) : selectedEnd;
  if (endDate <= startDate) return null;
  return { startDate, endDate, startMoved: startDate !== selectedStart };
};

/** Reads the dates the calendar passes to the create wizard. Null unless both are usable. */
export const readPrefillDates = (searchParams) => {
  const startDate = searchParams.get("startDate");
  const endDate = searchParams.get("endDate");
  if (!isDayKey(startDate) || !isDayKey(endDate) || startDate >= endDate) return null;
  return { startDate, endDate };
};
