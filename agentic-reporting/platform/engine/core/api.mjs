// The functions the other parts use (CONTRACT.md, section 9). Until index.mjs calls use(), they work on a log in memory.
//   import { append, read, subscribe, now, status } from "../core/api.mjs";
import { createCore } from "./core.mjs";
export { createCore };
/** freeText(event): what a person may have written in it, or null. FREE_TEXT: the types made for it. */
export { EventError, FREE_TEXT, freeText } from "./event.mjs";
export { LogUnavailable } from "./log.mjs";

let core = null;
const the = () => (core ??= createCore({ at: "2026-07-14T09:00:00Z", speed: 1 }));
/** Everybody works on this core from now on. For index.mjs, and for tests that want a fresh log. Closing the old one is up to whoever made it. */
export function use(c) { core = c; return c; }

/** { type, source, key, stand_in, trust, actor, place?, campaign?, data?, cause? or causes?, at? } -> the stored event. The same source and key: the first event again. Synchronous. */
export const append = (event) => the().append(event);
/** transaction(() => { read(…); append(…); }): all of it is stored or nothing. Synchronous only; subscribers hear of it once it is stored. */
export const transaction = (work) => the().transaction(work);
/** { after, before, type (one or a list), place (with everything inside it), chain, run, latest, limit } -> events, oldest first; newest first with latest: true. Synchronous. */
export const read = (filter) => the().read(filter);
/** One event by its id, or undefined. */
export const get = (id) => the().get(id);
/** Every event in order, from where `name` stopped, at least once. The handler may be async; if it throws, the event comes again. -> stop()
 * { wants: (event) => freeText(event) !== null }: only these, in a line of its own that doesn't wait behind the other subscribers' events. { types: [...] } does the same by type. */
export const subscribe = (name, handler, options) => the().subscribe(name, handler, options);
/** { at, speed, replay, run }. Setting the clock back begins a new run; facts and limits count only events of the present run: read({ run: now().run }). */
export const now = () => the().now();
/** The live status for one person, limited to their area. */
export const status = (who) => the().status(who);
/** { ok, reason }: whether the log is whole and writable and the disk has room. The gate asks before every action; anything but ok: true means no action. */
export const trustworthy = () => the().trustworthy();
/** The days on which the campaign works, as 2026-07-02 in its own time zone; null when the prepared data doesn't say. */
export const workDays = () => the().parts.feeder?.feed.work_days ?? null;
/** { title } if the silence of this place at that time comes from an example added for the demo (ENGINE_SCENARIO), otherwise null. */
export const example = (place, at) => { const x = the().parts.feeder?.feed.example, t = Date.parse(at); return x && x.place === place && t >= Date.parse(x.from) && t < Date.parse(x.until) ? { title: x.title } : null; };
/** What was reported by call, as data (calls.mjs): { place, from?, to?, open?, ids? } -> count, kinds, places, reports. null while ENGINE_CALLS isn't on. */
export const callReport = (o) => the().parts.calls?.report(o) ?? null;
/** The connector that makes the call page ring, or null while ENGINE_CALLS isn't on. */
export const callLine = () => the().parts.calls?.line ?? null;
/** Every place the prepared data knows, as paths; empty while there is no prepared data. */
export const places = () => the().parts.feeder?.feed.places ?? [];
