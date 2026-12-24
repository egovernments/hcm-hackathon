// The gate as Core uses it (CONTRACT.md, sections 9 and 12): one gate on Core's log, and errors in the form for the pages.
// Inside the engine and in tests, createGate() of gate.mjs gives the plain events instead.
// Settings: ENGINE_CALLS_AFTER (for the stage: this many callers are enough, instead of calls.yaml), ENGINE_EMAIL=test-inbox (off without it) with ENGINE_EMAIL_KEY_FILE, and ENGINE_EMAIL_AT for a trial's share service, ENGINE_STATE, ENGINE_RULES, ENGINE_ASK_EXPIRES_SECONDS, ENGINE_CONNECTOR_DELAY_MS
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import * as core from "../core/api.mjs";
import * as agents from "../agents/api.mjs";
import { emailConnector } from "./email.mjs";
import { createGate } from "./gate.mjs";
export { personId } from "./rights.mjs";

let gate = null;
const the = () => gate ?? fail(503, "not_ready", "The engine is still starting.");
/** Anything but the exact word is a mistake and says so; it never quietly means "on". */
export function emailFrom(env) {
  if (!env.ENGINE_EMAIL || env.ENGINE_EMAIL === "off") return undefined;
  if (env.ENGINE_EMAIL !== "test-inbox") throw new Error("ENGINE_EMAIL can only be test-inbox or off.");
  if (!env.ENGINE_EMAIL_KEY_FILE) throw new Error("ENGINE_EMAIL needs ENGINE_EMAIL_KEY_FILE, the file with the engine's own key for the share service.");
  return emailConnector({ at: env.ENGINE_EMAIL_AT || undefined, keyFile: env.ENGINE_EMAIL_KEY_FILE });
}
const number = (env, name) => { if (!env[name]) return undefined; const n = Number(env[name]); if (!(n > 0)) throw new Error(`${name} must be a number above 0.`); return n; };
function callersFrom(env) { const n = number(env, "ENGINE_CALLS_AFTER"); if (n !== undefined && !(Number.isInteger(n) && n <= 20)) throw new Error("ENGINE_CALLS_AFTER must be a whole number from 1 to 20."); return n; }
/** An error the server may show: status, code, a sentence without foreign places, and the request as it is now. */
const fail = (status, code, text, request) => { throw Object.assign(new Error(text), { status, code, ...(request && { request }) }); };
const STATUS = { form: 400, role: 403, own: 403, area: 404 }; // everything else: 409, it changed meanwhile

export function start({ env = process.env, places = core.places(), timeZone, targets } = {}) {
  const state = env.ENGINE_STATE ?? join(import.meta.dirname, "../state");
  mkdirSync(state, { recursive: true });
  gate = createGate({ core, agents, places, timeZone, targets, rulesDir: env.ENGINE_RULES || undefined, outbox: join(state, "outbox.jsonl"), email: emailFrom(env), calls: core.callLine?.() ?? undefined, callsAfter: callersFrom(env), askExpiresSeconds: number(env, "ENGINE_ASK_EXPIRES_SECONDS"), connectorDelayMs: number(env, "ENGINE_CONNECTOR_DELAY_MS") });
  gate.start();
}
export const tick = () => the().tick();
export const stop = (reason) => gate?.stop(reason);
export const onEvent = (event) => the().onEvent(event);
/** Which events belong in that second line: everything a person may have written, and what a person reports without a word. */
export { isWritten as wantsFirst } from "./rules.mjs";
/** For Core's second line, `gate-first`: reports about somebody's health, ahead of everything else. */
export const onFirst = (event) => the().onFirst(event);
/** { action, input, by: { kind, id }, cause, level? } -> { level, decided_by, event } */
export const propose = (p) => the().propose(p);
export const fact = (name, o) => the().fact(name, o);
/** Somebody calls and names only places outside their area: { place, say } with the sentence they hear, otherwise null. Never for words that may be about somebody's health. */
export const callArea = (who, text) => the().callArea(who, text);
export const idle = () => the().idle();
/** { mode, since }. Without a gate that runs: stopped. */
export const mode = () => (gate ? { mode: gate.mode(), since: gate.modeSince() } : { mode: "stopped", since: null });
export function setMode(mode, who) {
  try { return { in_flight: the().setMode(mode, who).data.in_flight }; }
  catch (e) { const known = { MODE: [400, "mode"], ROLE: [403, "role"], HALTED: [409, "stopped"] }[e.code]; if (!known) throw e; return fail(...known, e.message); }
}

/** yes/no, `result` for an unsure action, or `again` -> { request } as in ui/dev/API.md */
export function answer({ asked, who, yes, contents_hash, result, again }) {
  const g = the(), request = () => g.request(asked, who);
  const event = again ? g.askAgain({ asked, who, contents_hash }) : result !== undefined ? g.settle({ asked, who, result }) : g.answer({ asked, who, yes, contents_hash });
  if (!event) fail(404, "not_found", "There is no such request.");
  if (event.type === "answer.refused") { const { code, reason } = event.data, status = STATUS[code] ?? 409; fail(status, status === 404 ? "not_found" : code, status === 404 ? "There is no such request." : reason, status === 409 ? request() : undefined); }
  if (!again) return { request: request() };
  return { request: g.request(event.data.action_id, who) ?? fail(409, "refused", `It can't be asked for again: ${event.data.reason}`, request()) };
}
/** A person's own proposal, without the model (byhand.mjs). `campaign`: the campaign the engine follows. */
const HAND = { form: 400, role: 403, place: 404, story: 404, key: 409, stopped: 409, too_many: 429, already: 409, changed: 409, waits: 409, refused: 409, limit: 409 };
const byHand = (work) => { try { return work(); } catch (e) { return e.plain ? fail(HAND[e.code], e.code, e.message) : (() => { throw e; })(); } };
export const canPropose = (who, options) => the().canPropose(who, options);
export const checkByHand = (who, body, options) => byHand(() => the().checkByHand(who, body, options));
export const proposeByHand = (who, body, options) => byHand(() => the().proposeByHand(who, body, options));
/** The desk asks the warehouse for the officer in charge (warehouse.mjs): what they may do and how it stands, what a yes would mean, the yes itself, and the same inside a call to them. */
export const warehouse = { list: (who) => the().warehouse.list(who), check: (who, body, options) => byHand(() => the().warehouse.check(who, body, options)), ask: (who, body, options) => byHand(() => the().warehouse.ask(who, body, options)), step: (who, x) => the().warehouse.step(who, x), answer: (who, x) => byHand(() => the().warehouse.answer(who, x)) };
export const waiting = (who) => the().waiting(who);
export const unseen = (who) => the().unhandled(who).items;
export function seen(id, who) { const e = the().markSeen({ id, who }); return e ? { seen_at: e.recorded_at } : fail(404, "not_found", "There is no such report."); }
/** "I'm looking after this": { by, at } (ui/dev/API.md) */
export function careFor(chain, who, options) {
  const { error, ...now } = the().care(chain, who, options);
  if (error === "not_found") fail(404, "not_found", "There is no such report about somebody's health.");
  if (error === "role") fail(403, "role", "Only the person responsible for this place, or a boss above them, can take it.");
  if (error === "taken") throw Object.assign(new Error("Somebody else is looking after it already."), { status: 409, code: "taken", ...now });
  return now;
}
export { careFor as care };
/** What a collected message stands for, complete: { total, outside, items } (ui/dev/API.md) */
export const held = (id, who) => the().held(id, who) ?? fail(404, "not_found", "There is no such message.");
export const canReply = (who, events) => the().canReply(who, events);
export const rules = () => the().rules();
export const actions = () => the().actions();
export const mayEngine = (who, right) => the().mayEngine(who, right);
export const status = () => the().status();
