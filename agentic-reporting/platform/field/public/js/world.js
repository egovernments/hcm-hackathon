// What no case can change: teams, families, signal, flat phones, and where things go wrong. Everything follows from the seed.
import { WARDS } from "./assumptions.js";

export const LEAVE = 7 * 60, BACK = 17 * 60; // minutes since midnight
/** A number from 0 to 1 that depends only on what is asked: the seed and three numbers that name the thing. */
export function chance(seed, a, b = 0, c = 0) {
  let h = seed ^ 0x9e3779b9;
  h = Math.imul(h ^ (a + 0x7f4a7c15), 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  h = Math.imul(h ^ (b + 0x7f4a7c15), 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  h = Math.imul(h ^ (c + 0x7f4a7c15), 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
export const KIND = { km: 1, signal: 2, flat: 3, flatAt: 4, out: 5, refuse: 6, bag: 7, order: 8, value: 9, spare: 10, again: 11, self: 12, from: 13, word: 14, yes: 15 };
const share = (total, n, i) => Math.floor((total * (i + 1)) / n) - Math.floor((total * i) / n);

/** `short` teams get too little medicine each morning, `stops` other teams stop going out, both from some day on. The first short team is in Belozu and short from day 1, on purpose. */
export function makeWorld(seed, { short = 1, stops = 0 } = {}, days = 1) {
  const teams = [];
  for (const [w, ward] of WARDS.entries()) for (let i = 0; i < ward.teams; i++) {
    const id = teams.length, at = (kind, n, m) => chance(seed, KIND[kind], id * 1000 + (m ?? 0), n), workers = share(ward.workers, ward.teams, i), homes = [];
    for (let n = 0, all = days * share(ward.visits, ward.teams, i); n < all; n++) homes.push({ out: at("out", n), refuse: at("refuse", n), again: at("again", n) });
    teams.push({
      id, ward: ward.name, number: i + 1, workers, homes,
      far: 0.5 + at("km"), // times the average distance
      signal: at("signal"), // the lower, the better: a call or an SMS gets out where this is below its share
      self: at("self"),
      phones: Array.from({ length: days }, (_, d) => Array.from({ length: workers }, (_, n) => ({ flat: at("flat", n, d), at: LEAVE + at("flatAt", n, d) * (BACK - LEAVE) }))),
      shortFrom: Infinity, bag: Infinity, stopsFrom: Infinity, order: at("order") - (w === 0 ? 1 : 0),
    });
  }
  const [first, ...others] = [...teams].sort((a, b) => a.order - b.order), rest = others.sort((a, b) => chance(seed, KIND.order, a.id, 1) - chance(seed, KIND.order, b.id, 1));
  const someDay = (t) => Math.floor(chance(seed, KIND.from, t.id) * days), list = [first, ...rest];
  for (const t of list.slice(0, short)) { t.shortFrom = t === first ? 0 : someDay(t); t.bag = Math.round((t.homes.length / days) * (0.1 + 0.3 * chance(seed, KIND.bag, t.id))); }
  for (const t of list.slice(-stops || list.length)) t.stopsFrom = someDay(t);
  return { seed, days, teams, spare: Array.from({ length: days }, (_, d) => chance(seed, KIND.spare, d)) };
}
