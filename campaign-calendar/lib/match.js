import { daysBetween } from "./dates.js";

const MOVED_WITHIN = 60; // days. Further away than this, the same name is more likely a new round
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
const places = (c) => [...c.districts].sort().join();
/** References we made up ourselves. One the owner chose says two campaigns are different, whatever their names. */
const isOurs = (reference) => /^[0-9a-f-]{36}$/.test(reference) || reference.includes("|");

/**
 * Finds which of an organisation's campaigns each row is about, so that sending a plan again updates it.
 * In order: the same reference; the same name, start and districts; the same name in a shared district with
 * other dates, when it is near and still ahead. A row the owner calls new (asNew) matches only by reference.
 * `existing` holds campaigns as they are now. One that follows HCM also has `original`, as its owner wrote it.
 */
export const matchRows = (rows, existing, today) => {
  const found = rows.map(() => null), taken = new Set();
  const take = (i, c) => { found[i] = c; taken.add(c.id); };
  const versions = (c) => (c.original ? [c, c.original] : [c]);
  const free = (r) => existing.filter((c) => !taken.has(c.id) && (!r.reference || isOurs(c.reference)));
  const waiting = () => rows.map((r, i) => [r, i]).filter(([r, i]) => r && !found[i] && !r.asNew);

  rows.forEach((r, i) => { const c = r?.reference && existing.find((x) => x.reference === r.reference && !taken.has(x.id)); if (c) take(i, c); });
  waiting().forEach(([r, i]) => { const c = free(r).find((x) => versions(x).some((v) => same(v.name, r.name) && v.start === r.start && places(v) === places(r))); if (c) take(i, c); });
  // Nearest first, so two rounds with one name are not swapped
  waiting().flatMap(([r, i]) => free(r).filter((c) => c.status !== "cancelled" && c.end >= today).flatMap((c) => versions(c)
    .filter((v) => same(v.name, r.name) && v.districts.some((d) => r.districts.includes(d)))
    .map((v) => ({ i, c, days: Math.abs(daysBetween(v.start, r.start)) }))))
    .filter((x) => x.days <= MOVED_WITHIN).sort((a, b) => a.days - b.days)
    .forEach(({ i, c }) => { if (!found[i] && !taken.has(c.id)) take(i, c); });
  return found;
};
