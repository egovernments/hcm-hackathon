// Why a place shows zero or nothing: one rule for the page, files, messages, chat and the writer. Nothing here needs Node.
// The rule is our campaign expert's: "If a user has logged in from a boundary, we can safely assume that the campaign has started."
// The sentence gives only the evidence. A sign-in proves a sign-in, and a phone working offline may show none for days.
// Never say how many people signed in where fewer than 5 are assigned: this file gives no number at all.
import { percent } from "./figures.mjs";
export const STATES = {
  data: "Started, with data",
  silent: "Started, no data synced yet",
  postponed: "Postponed",
  waiting: "Not started yet, as far as we can tell",
  later: "Starts later", // not one of the expert's four: the start date was never moved and has not come yet
  unknown: "No records, reason unknown",
};
/** Which to look at first. */
export const FIRST = ["silent", "waiting", "unknown", "postponed", "later", "data"];
const iso = (d) => (d === null || d === undefined || d === "" ? null : (d instanceof Date || typeof d === "number" ? new Date(d).toISOString() : String(d)).slice(0, 10));
const day = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
/**
 * p: { records, startDate, movedTo, firstLogin, loginsKnown, phoneRegistered }, for one place and one cycle. asOf: the last day the reader is looking at.
 * records: up to asOf. firstLogin: the first login or phone sync from that place in the cycle (a phone can't sync without a login).
 * loginsKnown: true only when we do get login information for this place. Left out means no, and then we never say "not started".
 */
export function placeState(p, asOf) {
  const at = iso(asOf), start = iso(p.startDate), moved = iso(p.movedTo), login = iso(p.firstLogin), out = (state, sentence, more) => ({ state, label: STATES[state], sentence, ...more });
  if (!at) throw new Error("placeState needs the date the reader is looking at");
  if (p.records > 0) return out("data", "Started, and records have arrived.");
  if (login && login <= at) return out("silent", "Someone here has signed in, but no records have arrived.");
  if (moved && moved > at) return out("postponed", `Postponed: the start was moved to ${day(moved)}.`, { newDate: moved });
  if (!moved && start && start > at) return out("later", `Starts on ${day(start)}.`, { startDate: start });
  const due = moved ?? start;
  // DIGIT 3.0 keeps every login (in Keycloak); DIGIT 2.9 keeps none. A registered phone is not a login, so it never means "started".
  if (p.loginsKnown !== true && p.phoneRegistered === true) return out("unknown", "A phone is registered, but no records have arrived.", { phoneRegistered: true });
  if (p.loginsKnown !== true || !due) return out("unknown", "No records, reason unknown: we have no login information for this place.");
  return out("waiting", "Nobody here has signed in yet, as far as we can tell.", { startDate: due });
}
/** Several places read as one, such as a facility's communities. Any login means started; "postponed" needs every one of them moved; one place without login information is enough for "unknown". */
export function together(places) {
  const min = (k) => places.map((p) => iso(p[k])).filter(Boolean).sort()[0] ?? null, moved = places.length > 0 && places.every((p) => iso(p.movedTo));
  return { records: places.reduce((n, p) => n + (p.records ?? 0), 0), firstLogin: min("firstLogin"), startDate: min("startDate"), movedTo: moved ? min("movedTo") : null, loginsKnown: places.length > 0 && places.every((p) => p.loginsKnown === true), phoneRegistered: places.some((p) => p.phoneRegistered === true) };
}
/**
 * Coverage two ways. overall: every target counted. started: places postponed or not started left out of both parts; "unknown" stays in.
 * left: how many places are left out, by state label (measure "places" split by place_state), or by state key. Show both only if `both` is true.
 */
export function coverageWhereStarted({ overall, started, left = {}, unit = ["community", "communities"] }) {
  const get = (k) => left[STATES[k]] ?? left[k] ?? 0, bits = [["postponed", "postponed"], ["waiting", "not started"], ["later", "starting later"]].map(([k, w]) => [get(k), w]).filter(([n]) => n > 0);
  if (!bits.length || typeof overall !== "number") return { both: false, sentence: "" };
  const said = bits.map(([n, w], i) => (i ? `${n} ${w}` : `${n} ${n === 1 ? unit[0] : unit[1]} ${w}`)).join(", ");
  if (typeof started !== "number") return { both: false, sentence: `Left out: ${said}. The campaign has not started anywhere here.`, left: said };
  const both = Math.round(overall * 100) !== Math.round(started * 100); // a second figure is worth a line from about a point on; how it is written is percent()'s business
  return { both, sentence: both ? `${percent(overall)} of the whole target; ${percent(started)} where the campaign has started. Left out of the second: ${said}.` : "", left: said };
}
