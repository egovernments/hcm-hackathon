// The campaigns of a campaign manager, as POST /campaign/v1/_search lists them, and what the dates of one mean for its rules.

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

/**
 * The rules stay as they are from a campaign's first day to its last, both included: { locked, note }. `today` is the
 * campaign's own day (YYYY-MM-DD). Without dates nothing is known, so nothing is locked: the engine has the last word.
 */
export function rulesOn(campaign, today, tz) {
  const [from, to] = [campaign?.startDate, campaign?.endDate].map((ms) => (ms ? isoDay(ms, campaign.tz || tz) : null));
  if (!from && !to) return { locked: false, note: null };
  if (from && today < from) return { locked: false, note: `You can change them until the campaign starts on ${formatDate(from)}.` };
  if (to && today > to) return { locked: false, note: `The campaign ended on ${formatDate(to)}, so you can change them.` };
  const dates = [from && `from ${formatDate(from)}`, to && `until ${formatDate(to)}`].filter(Boolean).join(" ");
  return { locked: true, note: `The campaign runs ${dates}. You can change the rules again when it is over.` };
}
