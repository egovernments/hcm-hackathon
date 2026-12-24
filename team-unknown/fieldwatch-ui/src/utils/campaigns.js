// The campaigns of a campaign manager, as POST /campaign/v1/_search lists them.

import { formatDate, isoDay } from "./format.js";

/** "10 Jun 2026 to 14 Jun 2026", in the campaign's own time zone. Null without dates. */
export function campaignDates(c, tz) {
  const [from, to] = [c.startDate, c.endDate].map((ms) => ms && formatDate(isoDay(ms, c.timezone || tz)));
  if (from && to) return `${from} to ${to}`;
  return from ? `From ${from}` : to ? `Until ${to}` : null;
}

/** The campaign of the login first, also when the list does not name it. Then the ones FieldWatch runs, the newest first. */
export function inOrder(list, own) {
  const current = list.find((c) => c.campaignNumber === own.campaignNumber) || own;
  const others = list.filter((c) => c.campaignNumber !== own.campaignNumber)
    .sort((a, b) => !!b.running - !!a.running || (b.startDate ?? 0) - (a.startDate ?? 0) || a.campaignNumber.localeCompare(b.campaignNumber));
  return [{ ...current, running: true }, ...others];
}
