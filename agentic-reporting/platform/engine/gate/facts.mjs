// The fixed list of facts. Each is worked out from the events of the present run in the log, never from the live data service.
// A fact is null, with a reason, when nobody has told us or when it is too old. Never 0.
import { percentValue } from "../../../app/catalogue/figures.mjs";
import { inside } from "./places.mjs";
const HOUR = 3600_000, DAY = 24 * HOUR;

const latest = (type) => (x) => { const e = x.last(type); return e && { value: e.data.value, unit: e.data.unit, event: e }; };
const today = (type) => (x) => { const all = x.today(type).filter((e) => Number.isFinite(e.data.count)); return all.length ? { value: all.reduce((n, e) => n + e.data.count, 0), event: all.at(-1) } : null; };
const FIELD_TYPES = ["stock.level", "stock.received", "sync.up", "refusal.reported", "side_effect.reported", "delivery.recorded_batch", "agent.answered"];
/** Why there is no value although records of this kind have come. Without any record it stays "Nobody has told us." (CONTRACT.md 72). */
const notToday = (type, none, counted = none) => (x) => (x.today(type).length ? counted : x.all(type).length ? none : null);
const DELIVERED = "delivery.recorded_batch", noneYet = (x) => (x.all("sync.up").length ? "No records have arrived from this place so far." : null);
/** max_age: older than this, in campaign time, it no longer counts. */
export const FACTS = {
  "stock.balance": { label: "Stock recorded", unit: "doses", max_age: 48 * HOUR, source: "Stock records", get: (x) => { const got = latest("stock.level")(x); return got && { ...got, label: got.event.data.item ? `Stock recorded, ${got.event.data.item}` : "Stock recorded, all medicines together" }; } },
  "stock.last_received": { label: "Last delivery received", unit: "doses", max_age: 14 * DAY, source: "Stock records", get: latest("stock.received") },
  "sync.up_today": { label: "Syncs up today", unit: "syncs", max_age: DAY, source: "Records received", get: today("sync.up"), why: notToday("sync.up", "No records received today.") },
  "sync.last_up": { label: "Last sync up", unit: null, max_age: 30 * DAY, source: "Records received", get: (x) => { const e = x.last("sync.up", (d) => d.count > 0); return e && { value: e.at, event: e }; }, why: noneYet },
  "sync.hours_since_up": { label: "Hours since the last sync up, on working days", unit: "hours", max_age: 30 * DAY, source: "Records received",
    get: (x) => { const e = x.last("sync.up", (d) => d.count > 0); return e && { value: Math.floor(x.workTime(Date.parse(e.at)) / HOUR), event: e }; }, why: noneYet },
  "campaign.rest_day": { label: "A day without planned work", unit: null, max_age: Infinity, source: "Campaign plan", get: (x) => ({ value: x.rests(x.at), as_of: new Date(x.at).toISOString() }) },
  "refusals.today": { label: "Refusals today", unit: "refusals", max_age: DAY, source: "Visit records", get: today("refusal.reported"), why: notToday("refusal.reported", "No refusals reported today.", "Refusals were reported today, but without a number.") },
  "side_effects.today": { label: "Side effects reported today", unit: "reports", max_age: DAY, source: "Reports", get: (x) => { const all = x.today("side_effect.reported"); return all.length ? { value: all.length, event: all.at(-1) } : null; }, why: notToday("side_effect.reported", "No side effects reported today.") },
  "coverage.today": { label: "Share of today's target reached", unit: "percent", max_age: DAY, source: "Delivery records", get: (x) => x.share(x.today("delivery.recorded_batch"), x.target?.day), why: (x) => notToday(DELIVERED, "No deliveries recorded today.", x.target?.day > 0 ? "Deliveries were recorded today, but not all with a number." : "No daily target is set for this place.")(x) },
  "coverage.campaign": { label: "Share of the campaign's target reached", unit: "percent", max_age: 2 * DAY, source: "Delivery records", get: (x) => x.share(x.all("delivery.recorded_batch"), x.target?.campaign), why: (x) => (!x.all(DELIVERED).length ? null : x.target?.campaign > 0 ? "Deliveries were recorded, but not all with a number." : "No campaign target is set for this place.") },
  "findings.left": { label: "Findings left to the coordinator in the last hour", unit: "findings", max_age: Infinity, source: "Event log",
    get: (x) => ({ value: x.all("agent.answered").filter((e) => e.data.left_to && x.at - Date.parse(e.at) < HOUR).length, as_of: new Date(x.at).toISOString() }) },
  "follow_up.made": { label: "Requests of this story that somebody follows up", unit: "requests", max_age: Infinity, source: "Event log", get: (x) => (x.chain ? { value: x.followUpsMade(x.chain), as_of: new Date(x.at).toISOString() } : null) },
  "follow_up.open": { label: "Open follow-ups of this story", unit: "requests", max_age: Infinity, source: "Event log", get: (x) => (x.chain ? { value: x.openFollowUps(x.chain), as_of: new Date(x.at).toISOString() } : null) },
};

/** targets: { [place]: { day, campaign } }, if the prepared data has them. */
/** What stands instead of a figure that a district or state doesn't have itself. The engine counts who has a current one (an older figure doesn't count, but its place did report) and never adds up: a total comes only from the data service. */
export const noneAbove = (place, below) => { const name = place.split("/").at(-1);
  return !below ? `No figure for ${name} itself.` : below.reported === 0 ? `No figure for ${name} itself, and no current one from the places below it.`
    : `No figure for ${name} itself. ${below.reported} of the ${below.of} ${below.of === 1 ? "place" : "places"} directly below it ${below.reported === 1 ? "has" : "have"} a current one.`; };
/** The same facts for somebody whose area may be smaller: how many places have reported is only for people who may see those places. */
export const factsFor = (area, facts) => facts.map((f) => { if (!f.below || inside(area, f.place)) return f; const { below, ...rest } = f; return { ...rest, reason: noneAbove(f.place) }; });
export function createFacts({ core, ledger, rights, targets = {}, places = [], timeZone = "Africa/Lagos" }) {
  // The days on which the campaign works, or null when no plan says so: then every day counts.
  const planned = () => { const d = core.workDays?.(); return d ? new Set(d) : null; };
  const dayOf = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone, dateStyle: "short" }).format(ms);
  let seen = { run: null, seq: 0, byPlace: new Map() }; // the field events of the present run, by type and place; follows the log
  function eventsOf(type, place) {
    const { run } = core.now();
    if (seen.run !== run) seen = { run, seq: 0, byPlace: new Map() };
    for (;;) {
      const page = core.read({ after: seen.seq, run, type: FIELD_TYPES, limit: 5000 });
      for (const { seq, type: t, place: p, at, data, stand_in } of page) {
        const k = `${t}|${p}`; if (!seen.byPlace.has(k)) seen.byPlace.set(k, []);
        seen.byPlace.get(k).push({ at, data, stand_in }); seen.seq = seq;
      }
      if (page.length < 5000) return seen.byPlace.get(`${type}|${place}`) ?? [];
    }
  }
  function view(place, at, chain, item) {
    const all = (type) => eventsOf(type, place).filter((e) => Date.parse(e.at) <= at && (!item || !e.data.item || e.data.item === item));
    return {
      rests: (ms) => { const plan = planned(); return plan ? !plan.has(dayOf(ms)) : false; },
      /** The time since `from`, without the days on which nobody was to work. In steps of an hour, so summer time does no harm. */
      workTime(from) { const plan = planned(); if (!plan) return at - from; let sum = 0; for (let t = from; t < at; t += HOUR) if (plan.has(dayOf(t))) sum += Math.min(HOUR, at - t); return sum; },
      at, chain, target: targets[place], all, openFollowUps: (c) => ledger.openFollowUps(c).filter((f) => !f.hand).length, followUpsMade: (c) => ledger.followUps().filter((f) => !f.hand && f.run === core.now().run && f.chains.includes(c)).length,
      last: (type, ok = () => true) => all(type).filter((e) => ok(e.data)).reduce((a, b) => (a && a.at > b.at ? a : b), undefined),
      today: (type) => { const day = dayOf(at); return all(type).filter((e) => at - Date.parse(e.at) < DAY + HOUR && dayOf(Date.parse(e.at)) === day); },
      share: (events, target) => (events.length && target > 0 ? { value: percentValue(events.reduce((n, e) => n + e.data.count, 0) / target), event: events.at(-1) } : null),
    };
  }
  /** -> { fact, label, value, unit, as_of, source, stand_in, place, reason? }. `who` (sign-in claims), if given, must cover the place. */
  function fact(name, { place, at = core.now().at, who, chain = null, item = null, kept_at = place } = {}) {
    if (!Object.hasOwn(FACTS, name)) return { fact: String(name), label: "Unknown fact", value: null, unit: null, as_of: null, source: null, stand_in: false, place, reason: "There is no such fact." };
    const f = FACTS[name], base = { fact: name, label: f.label, unit: f.unit, source: f.source, stand_in: false, place };
    const none = (reason, as_of = null) => ({ ...base, value: null, as_of, reason });
    if (who && !rights.covers(who, place)) return none("The place is outside the area.");
    const now = Date.parse(at), x = view(place, now, chain, item), got = f.get(x);
    if (!got || got.value === undefined || got.value === null || Number.isNaN(got.value)) return nobody(name, none, { place, at, chain, item, kept_at, why: inside(kept_at, place) ? f.why?.(x) : null });
    const as_of = got.as_of ?? got.event.at;
    if (now - Date.parse(as_of) > f.max_age) return none("The last value is too old.", as_of);
    return { ...base, label: got.label ?? f.label, value: got.value, unit: got.unit ?? f.unit, as_of, stand_in: got.event?.stand_in ?? false };
  }
  /** No value: at a place with places below, how many of those directly below have one, themselves or further down. `kept_at`: the place of the event that will hold it; whoever may see only that place doesn't get the count. */
  function nobody(name, none, { place, kept_at, why, ...o }) {
    const under = places.filter((p) => p !== place && inside(place, p)); if (!under.length) return none(why ?? "Nobody has told us.");
    const has = (p) => fact(name, { ...o, place: p }).value !== null, next = under.filter((p) => p.split("/").length === place.split("/").length + 1);
    const below = { reported: next.filter((n) => under.some((p) => inside(n, p) && has(p))).length, of: next.length };
    return factsFor(kept_at, [{ ...none(noneAbove(place, below)), below }])[0];
  }
  return { fact, label: (name) => (Object.hasOwn(FACTS, name) ? FACTS[name].label : name), names: Object.keys(FACTS), list: () => Object.entries(FACTS).map(([id, { label, unit }]) => ({ id, label, unit })) };
}
