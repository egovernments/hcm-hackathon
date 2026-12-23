// A clash is two campaigns in the same district on the same days. Nothing else decides it.
import { daysBetween, overlap } from './dates.js';

const sameType = (a, b) => a.type.trim().toLowerCase() === b.type.trim().toLowerCase();

export const pairOf = (a, b) => [a, b].sort().join('~');

// says: what the calendar decided about this pair, "clash" or "combine". Its word goes before our own hint.
export function clashBetween(a, b, says = new Map()) {
  const districts = [];
  const places = new Map(b.areas.map((area) => [area.placeKey, area]));
  for (const mine of a.areas) {
    const theirs = places.get(mine.placeKey);
    const shared = theirs && overlap(mine.start, mine.end, theirs.start, theirs.end);
    if (shared) districts.push({ placeKey: mine.placeKey, district: mine.district, region: mine.region, country: mine.country, ...shared });
  }
  if (!districts.length) return null;
  const start = districts.map((d) => d.start).sort()[0];
  const end = districts.map((d) => d.end).sort().at(-1);
  const same = sameType(a, b);
  // The type never decides whether it is a clash, only what to look at first.
  const said = { combine: 'CAN_COMBINE', clash: 'CHECK_STAFF' }[says.get(pairOf(a.id, b.id))];
  const look = said ?? (same && a.source !== b.source && a.start === b.start && a.end === b.end ? 'MAYBE_SAME_CAMPAIGN' : same ? 'MAYBE_COMBINE' : 'CHECK_STAFF');
  return { id: pairOf(a.id, b.id), campaigns: [a, b].map(({ id, name, type, organisation, start: s, end: e, source }) => ({ id, name, type, organisation, source, start: s, end: e })), districts, start, end, look };
}

export function findClashes(campaigns, fromDay, says) {
  const byPlace = new Map();
  for (const c of campaigns) for (const area of c.areas) {
    if (!byPlace.has(area.placeKey)) byPlace.set(area.placeKey, []);
    byPlace.get(area.placeKey).push(c);
  }
  const seen = new Set();
  const clashes = [];
  for (const group of byPlace.values()) {
    for (let i = 0; i < group.length; i += 1) for (let j = i + 1; j < group.length; j += 1) {
      const key = pairOf(group[i].id, group[j].id);
      if (seen.has(key)) continue;
      seen.add(key);
      const clash = clashBetween(group[i], group[j], says);
      if (clash && (!fromDay || clash.end >= fromDay)) clashes.push(clash);
    }
  }
  return clashes.sort((x, y) => x.start.localeCompare(y.start) || y.districts.length - x.districts.length || x.id.localeCompare(y.id));
}

// Not a clash, but worth knowing: in one district, no day in common, and the second starts at most CLOSE_DAYS after the first ends.
export const CLOSE_DAYS = 14;
// "Round 1" and "Round 2" of one organisation follow each other on purpose.
const series = (c) => `${c.source}|${c.organisation ?? ''}|${c.name.toLowerCase().replace(/\d+/g, '').trim()}`;

export function findClose(campaigns, fromDay, says = new Map()) {
  const byPlace = Map.groupBy(campaigns.flatMap((c) => c.areas.filter((a) => a.end >= fromDay).map((area) => ({ c, area }))), (x) => x.area.placeKey);
  const pairs = new Map();
  for (const group of byPlace.values()) {
    const inOrder = group.sort((a, b) => a.area.start.localeCompare(b.area.start) || a.c.id.localeCompare(b.c.id));
    for (const [i, first] of inOrder.entries()) for (const next of inOrder.slice(i + 1)) {
      const gap = daysBetween(first.area.end, next.area.start);
      const id = pairOf(first.c.id, next.c.id);
      if (gap < 1 || gap > CLOSE_DAYS || series(first.c) === series(next.c) || clashBetween(first.c, next.c)) continue;
      const known = pairs.get(id) ?? { id, first: first.c, next: next.c, gap, places: [], sameType: sameType(first.c, next.c), canCombine: says.get(id) === 'combine' };
      known.places.push({ ...first.area, firstEnds: first.area.end, nextStarts: next.area.start });
      known.gap = Math.min(known.gap, gap);
      pairs.set(id, known);
    }
  }
  return [...pairs.values()].sort((a, b) => a.gap - b.gap || a.id.localeCompare(b.id));
}
