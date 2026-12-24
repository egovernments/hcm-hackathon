// What an event may look like, and how its hash is made. Pure functions: no database, no clock.
import { createHash, randomBytes } from "node:crypto";

export const TYPES = new Set([
  "delivery.recorded_batch", "visit.recorded_batch", "stock.received", "stock.reported_out", "stock.level", "refusal.reported", "side_effect.reported", "report.received", "report.seen", "report.taken", "proposal.made",
  "sync.up", "sync.down", "login",
  "rule.matched", "rule.skipped", "agent.called", "agent.answered", "agent.failed",
  "action.proposed", "action.refused", "action.logged_only", "action.alerted", "action.asked", "action.approved", "action.rejected", "action.expired", "action.escalated", "action.started", "action.done", "action.failed", "action.unsure", "action.settled", "answer.refused",
  "call.sorted", "call.collected", "call.ringing", "call.busy", "call.picked_up", "call.answered", "call.not_answered", "call.missed", "call.refused", "warehouse.wanted",
  "reply.received", "follow_up.due", "follow_up.closed",
  "engine.started", "engine.heartbeat", "engine.mode_changed", "clock.changed", "clock.hour", "rules.changed", "limit.reached", "handler.parked", "handler.resumed",
]);
/** The types that may carry what a person wrote, in `data.text`. Free text in any other type counts as a person's report too (CONTRACT.md, 58): see freeText. */
export const FREE_TEXT = new Set(["report.received", "proposal.made", "stock.reported_out", "refusal.reported", "side_effect.reported", "reply.received"]);
const OURS = new Set(["core", "gate", "agents"]); // what the engine writes itself is never a person's report, although it may quote one
// The only fields that may hold a word without being free text, and only while the value looks like a name or a code: no sentence, not long.
const CODE = /^[\p{L}\p{N}%][\p{L}\p{M}\p{N}._%+-]{0,23}(?: [\p{L}\p{M}\p{N}._%+-]{1,23})?$/u, KNOWN = new Set(["item", "unit", "channel"]);
/** The kinds of a report by call (calls.mjs). The word for the kind is ours, not the caller's: it must not count as something they said. */
export const CALL_KINDS = ["shortage", "refusal", "health", "data", "other"];
/**
 * Everything in the event that a person may have written, as one string, or null. Whoever delivered it: a feeder or a connector as actor, or `trust: "trusted"`,
 * doesn't make a sentence harmless. A field we don't know counts, also with a single word in it: "vomiting" is one.
 */
export function freeText(event) {
  if (OURS.has(event.source)) return null;
  const found = [], look = (v, name) => {
    if (typeof v === "string") { if (v.trim() && !(KNOWN.has(name) && CODE.test(v))) found.push(v.trim()); }
    else if (Array.isArray(v)) for (const x of v) look(x, name);
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) look(x, k);
  };
  const { by, action_id, ...reply } = event.data ?? {}, { proposed_by, ...proposal } = event.data ?? {}; // what the engine itself wrote beside the person's words, from the sign-in
  if (event.source === "capture" && event.data?.channel === "call" && CALL_KINDS.includes(event.data.kind)) { const { kind, ...said } = event.data; look(said); return found.length ? found.join("\n") : null; }
  look(event.source === "capture" && event.type === "reply.received" ? reply : event.source === "by-hand" && event.type === "proposal.made" ? proposal : event.data);
  return found.length ? found.join("\n") : null;
}
export const ACTOR_KINDS = new Set(["person", "agent", "rule", "connector", "system"]);
export const MAX_BYTES = 16 * 1024;
export const MAX_TEXT = 1000;
/** How somebody gave their answer in a call or asked for the warehouse there. The call page reads it as `answered_by`. */
export const ANSWERED_BY = Object.freeze(["voice", "button", "typed"]);
const SET_BY_CALLER = new Set(["type", "at", "source", "stand_in", "trust", "actor", "place", "campaign", "data", "cause", "causes", "key"]);
const NEEDS_CAUSE = /^(report\.taken|reply\.received|follow_up\.|rule\.|agent\.|action\.|answer\.)/;
// Fields that would hold something personal. Text a person typed can't be judged this way; see masked.
const PERSONAL = /^(name|full_?name|first_?name|last_?name|given_?name|family_?name|phone|phone_?number|mobile|msisdn|email|address|lat|latitude|lon|lng|longitude|gps|beneficiary|beneficiary_?id|individual_?id|username|user_?name)$/i;

export class EventError extends Error {
  constructor(code, message) { super(message); this.name = "EventError"; this.code = code; }
}
const refuse = (code, message) => { throw new EventError(code, message); };

/** JSON with sorted keys, so the same event always gives the same text. */
export function canonical(v) {
  if (Array.isArray(v)) return `[${v.map((x) => canonical(x ?? null)).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`;
  return JSON.stringify(v);
}
/** sha256 over the canonical JSON of the whole event without `hash`. `prev` is part of it. */
export function hashOf(event) {
  const { hash, ...rest } = event;
  return createHash("sha256").update(canonical(rest)).digest("hex");
}

const ABC = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** "ev_" and a ULID: 10 characters of time, 16 of chance. */
export function newId(ms = Date.now()) {
  let time = ""; for (let i = 0, t = ms; i < 10; i++, t = Math.floor(t / 32)) time = ABC[t % 32] + time;
  return `ev_${time}${[...randomBytes(16)].map((b) => ABC[b % 32]).join("")}`;
}

/** Email addresses are left out, and any run of seven or more digits, which is taken for a phone or id number. Dates stay. */
export const masked = (text) => text.replace(/[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]+/g, "[address removed]").replace(/\+?\d(?:[ ().-]{0,2}\d){6,}/g, (m) => /^\d{4}-\d{2}-\d{2}(\D|$)/.test(m) ? m : "[number removed]");

function personal(v, path = "data") {
  if (!v || typeof v !== "object") return;
  for (const [k, x] of Object.entries(v)) {
    if (!Array.isArray(v) && PERSONAL.test(k)) refuse("PERSONAL", `${path}.${k} looks like personal data, which the log never holds.`);
    personal(x, `${path}.${k}`);
  }
}
const text = (e, k, max) => { if (typeof e[k] !== "string" || !e[k].trim() || e[k].length > max) refuse("FORM", `An event needs "${k}": text of at most ${max} characters.`); };

/** The caller's part of an event, checked and complete, or an EventError. `now` is the campaign time in ms. */
export function check(input, now) {
  if (!input || typeof input !== "object" || Array.isArray(input)) refuse("FORM", "An event is an object.");
  for (const k of Object.keys(input)) if (!SET_BY_CALLER.has(k)) refuse("FORM", `"${k}" can't be set by the caller.`);
  if (!TYPES.has(input.type)) refuse("UNKNOWN_TYPE", `There is no event type "${String(input.type).slice(0, 60)}".`);
  const e = { place: null, campaign: null, data: {}, trust: "untrusted", ...input };
  e.causes = [...new Set(input.causes ?? (input.cause ? [input.cause] : []))]; e.cause = e.causes[0] ?? null;
  text(e, "source", 80); text(e, "key", 300);
  if (typeof e.stand_in !== "boolean") refuse("FORM", 'An event says with "stand_in" (true or false) whether it is simulated.');
  if (!["trusted", "untrusted"].includes(e.trust)) refuse("FORM", '"trust" is trusted or untrusted.');
  if (!e.actor || !ACTOR_KINDS.has(e.actor.kind) || typeof e.actor.id !== "string" || !e.actor.id) refuse("FORM", `An event needs an actor with a kind (${[...ACTOR_KINDS].join(", ")}) and an id.`);
  if (Object.keys(e.actor).some((k) => !["kind", "id", "role"].includes(k))) refuse("FORM", "An actor has only kind, id and role.");
  for (const k of ["place", "campaign"]) if (e[k] !== null) text(e, k, 300);
  if (e.causes.length > 50 || e.causes.some((c) => typeof c !== "string") || (input.cause && input.cause !== e.cause)) refuse("FORM", '"causes" is a list of at most 50 event ids, and "cause" its first entry.');
  if (!e.causes.length && (NEEDS_CAUSE.test(e.type) || ["agent", "rule", "connector"].includes(e.actor.kind))) refuse("NO_CAUSE", `"${e.type}" by ${e.actor.kind} "${e.actor.id}" needs the event that led to it.`);
  if (!e.data || typeof e.data !== "object" || Array.isArray(e.data)) refuse("FORM", '"data" is an object.');
  const ms = e.at === undefined ? now : Date.parse(e.at);
  if (!Number.isFinite(ms)) refuse("FORM", '"at" is a time such as 2026-07-14T09:12:00Z.');
  if (ms > now + 1000) refuse("FUTURE", `"at" (${e.at}) is later than the campaign's present time.`);
  e.at = new Date(ms).toISOString();
  personal(e.data);
  if (e.data.text !== undefined) {
    if (typeof e.data.text !== "string" || e.data.text.length > MAX_TEXT) refuse("TOO_LONG", `data.text is text of at most ${MAX_TEXT} characters.`);
    e.data = { ...e.data, text: masked(e.data.text) };
  }
  if (Buffer.byteLength(JSON.stringify(e)) > MAX_BYTES) refuse("TOO_BIG", `An event has at most ${MAX_BYTES} bytes.`);
  return e;
}
