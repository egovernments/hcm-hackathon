// Sums for the status page, for one area. Worked out from the log; what it keeps in memory is only how far it has read.
import { localDate } from "../../../services/share/time.mjs";

const RECORDS = "visit.recorded_batch"; // every delivery is also a visit, so adding both would count it twice
// What shows that data arrives from a place. A message somebody typed doesn't: the phones there can be silent all the same.
export const FIELD = [RECORDS, "delivery.recorded_batch", "stock.received", "stock.level", "sync.up"];
const COUNTED = [...new Set([...FIELD, "sync.down", "login"])];
const add = (o, k, n) => { o[k] = (o[k] ?? 0) + n; };

export function makeTally(log, zone) {
  const days = new Map(), dayOf = (at) => { const h = at.slice(0, 13); if (!days.has(h)) { if (days.size > 5000) days.clear(); days.set(h, localDate(at, zone)); } return days.get(h); };
  const kept = new Map();
  /** { records, last: { at, stand_in }, places: Map(place -> last), days: { date: { records, workers, phones, sign_ins } }, simulated: Set, uncounted: Set } */
  return function tally(run, area) {
    const key = area ?? "*"; let t = kept.get(key);
    if (!t || t.run !== run) kept.set(key, t = { run, seq: 0, records: null, last: null, places: new Map(), days: {}, simulated: new Set(), uncounted: new Set() });
    const end = log.last()?.seq ?? 0;
    for (;;) {
      const some = log.read({ run, after: t.seq, type: COUNTED, place: area, limit: 5000 });
      for (const e of some) {
        t.seq = e.seq; const day = dayOf(e.at), d = (t.days[day] ??= {}), n = e.data.count;
        if (e.stand_in) t.simulated.add(e.type);
        if (FIELD.includes(e.type)) { const l = { at: e.at, stand_in: e.stand_in }; if (!t.last || t.last.at <= e.at) t.last = l; const p = t.places.get(e.place); if (!p || p.at <= e.at) t.places.set(e.place, l); }
        if (e.type === RECORDS) { t.records = (t.records ?? 0) + n; add(d, "records", n); }
        if (e.type === "sync.down") add(d, "phones", n);
        if (e.type === "login") add(d, "sign_ins", n);
        // Different workers can only be added up when each is counted once a day. An hourly count alone doesn't tell.
        if (e.type === "sync.up") { if (Number.isInteger(e.data.first_today)) add(d, "workers", e.data.first_today); else t.uncounted.add(day); }
      }
      if (some.length < 5000) { t.seq = Math.max(t.seq, end); return t; }
    }
  };
}
