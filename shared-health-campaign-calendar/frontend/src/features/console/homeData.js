/**
 * What the console's Home shows, worked out from real campaigns only (the partner's own, from search with
 * mine: true, and the public calendar's list). Campaigns without a country are never matched on place.
 */
import { masterData } from "../../config/masterData";
import { nameKey } from "../calendar-view/countries";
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

/** Other organisations' campaigns running now or starting in the next 3 months, in the given country keys (every country when none). */
export const comingUp = (mine, all, today, countries = []) => {
  const ids = new Set(mine.map((c) => c.id));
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

const WEEK = 7 * 24 * 60 * 60 * 1000;

/** History steps (with .time in epoch ms) from the last 7 days before now. */
export const recentChanges = (items, now) => items.filter((h) => h.time && now - h.time <= WEEK && h.time <= now);

/** History steps from the last 7 days that came after the partner last chose "Mark All as Read" (seenAt, epoch ms). */
export const unreadOf = (items, seenAt, now) => recentChanges(items, now).filter((h) => h.time > (Number(seenAt) || 0));

/**
 * The calendar's country keys for one master-data country (ISO 3166 alpha-3 code): the keys its campaigns use
 * (the service's lower-case name, or a code), else the key the service would make from the country's name.
 */
export const keysForCountry = (code, campaigns, resolve = () => ({})) => {
  const country = masterData.Countries.find((c) => c.code === code);
  if (!country) return [];
  const names = [country.name, ...(country.aliases || [])].map(nameKey);
  const keys = [...new Set(campaigns.map((c) => c.countryKey).filter(Boolean))].filter(
    (k) => k.toUpperCase() === code || resolve(k).code === code || names.includes(nameKey(k))
  );
  return keys.length ? keys : [nameKey(country.name)];
};

/** Scrolls to a Home section, moves focus to it and flashes it, so the eye finds it (the metric cards and the bell). */
export const jumpTo = (id) => {
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView?.({ behavior: "smooth", block: "start" });
  el.focus({ preventScroll: true });
  el.classList.remove("is-flash");
  void el.offsetWidth; // restart the animation
  el.classList.add("is-flash");
  window.setTimeout(() => el.classList.remove("is-flash"), 1800);
};
