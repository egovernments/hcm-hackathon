/**
 * What the console's Home shows, worked out from real campaigns only (the partner's own, from search with
 * mine: true, and the public calendar's list). Campaigns without a country are never matched on place.
 */
import { span } from "../calendar-view/model";

const AHEAD = 90; // days: "the next 3 months"

/** The countries of the partner's campaigns (known ones only). */
export const countriesOf = (mine) => [...new Set(mine.map((c) => c.countryKey).filter(Boolean))];

/** Other organisations' campaigns that are not finished, in the partner's countries, on the same days as one of theirs. */
export const sameDays = (mine, all, today) => {
  const ids = new Set(mine.map((c) => c.id));
  const out = [];
  mine.forEach((a) => {
    if (!a.countryKey) return;
    const sa = span(a);
    all.forEach((b) => {
      if (ids.has(b.id) || b.countryKey !== a.countryKey) return;
      if (a.organisation && b.organisation && a.organisation === b.organisation) return;
      const sb = span(b);
      const from = Math.max(sa.s, sb.s, today);
      const to = Math.min(sa.e, sb.e);
      if (to >= from) out.push({ id: `${a.id}-${b.id}`, mine: a, other: b, from, to });
    });
  });
  return out.sort((x, y) => x.from - y.from);
};

/** Other organisations' campaigns running now or starting in the next 3 months: in the partner's countries, or anywhere. */
export const comingUp = (mine, all, today) => {
  const ids = new Set(mine.map((c) => c.id));
  const countries = countriesOf(mine);
  return all
    .filter((c) => !ids.has(c.id) && (!countries.length || countries.includes(c.countryKey)))
    .filter((c) => {
      const { s, e } = span(c);
      return e >= today && s <= today + AHEAD;
    })
    .sort((a, b) => span(a).s - span(b).s);
};

/** Mine running today, and mine not started yet. */
export const myCounts = (mine, today) => ({
  running: mine.filter((c) => span(c).s <= today && span(c).e >= today).length,
  later: mine.filter((c) => span(c).s > today).length,
});
