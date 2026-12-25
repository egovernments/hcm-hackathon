// The campaign desk asks the warehouse for medicine because the officer in charge wants it: in the desk's call to them (collect.mjs) or in their own call.
// The path is the one of every request: proposed, asked, a person's yes, sent, all in the log. The desk proposes, the officer says yes.
// Two people are always behind it (answers.mjs, "own"): the officer's yes is enough only where somebody else reported the shortage. Otherwise it is their proposal by hand, and the next one up decides.
import { sha256 } from "./yaml.mjs";
import { ANSWERED_BY, canonical } from "../core/event.mjs";
import { answer, currentHash, mayAnswer, waitsFor } from "./answers.mjs";
import { checkByHand, limitText, proposeByHand } from "./byhand.mjs";
import { unconfirmed, withSentence } from "./calls.mjs";
import { decide } from "./levels.mjs";
import { reached } from "./limits.mjs";
import { contents, performerData, record } from "./propose.mjs";
import { isAgent, personId } from "./rights.mjs";

const ACTION = "stock.request", TYPE = "warehouse.wanted", DESK = "campaign-desk";
/** The names the campaign uses for its medicines. Anything else that sounds like one isn't passed on. */
const MEDICINES = ["SPAQ", "sulfadoxine-pyrimethamine", "amodiaquine"];
const AMOUNT = /^([1-9]\d{0,5})(?: (doses|boxes))?$/;
const no = (code, text) => { throw Object.assign(new Error(text), { code, plain: true }); };

const STATE = { waiting: "waiting", approved: "approved", started: "approved", done: "done", rejected: "rejected", expired: "expired", failed: "failed", refused: "failed", unsure: "unsure" };
const FOUND = { arrived: "done", not_arrived: "failed", unknown: "unsure" }; // what a person found out about an unsure one
const stateOf = (a) => (a.state === "settled" ? FOUND[a.settled.data.result] : STATE[a.state]);
/** Every request for medicine for this place in the present replay that somebody was asked about, the newest last. */
const requests = (ctx, place) => ctx.ledger.actions().filter((a) => a.asked && a.run === ctx.core.now().run && a.proposed.data.action === ACTION && a.proposed.place === place && stateOf(a));
const went = (a) => ["approved", "done", "unsure"].includes(stateOf(a));
const sentAt = (a) => Date.parse((a.approved ?? a.started ?? a.asked).recorded_at);
/** The sentence for a request that waits, by whoever it really waits for: who proposed it doesn't say that. */
const waitingLine = (ctx, a) => (waitsFor(ctx, a)?.role === "district" ? "said_waiting" : "own_waits_above");
const simulated = (ctx, to) => ctx.connectorKind(to?.channel) === "preview";

/** What the officer can be offered for this place when nothing waits for them: a first request, or a repeat with the time since the last one. null while one waits for somebody else. */
export function offerFor(ctx, place) {
  const all = requests(ctx, place), last = all.findLast(went), to = ctx.directory.find("warehouse", place);
  if (!to || all.some((a) => a.state === "waiting")) return null;
  return { action: ACTION, place, desk: true, simulated: simulated(ctx, to), ...(last && { again: true, of: last.id, ago_ms: Math.max(0, ctx.realNow() - sentAt(last)) }) };
}

/** A report of a shortage at this place by somebody else, the newest: with it two people are behind the request. */
function reportBy(ctx, who, place) {
  const own = personId(who), run = ctx.core.now().run, asked = (r) => r.matches.some((m) => m.actions.some((id) => ctx.ledger.action(id)?.proposed.data.action === ACTION));
  return [...ctx.ledger.reports().values()].filter(({ event: e, ...r }) => e.run === run && e.place === place && e.actor.kind === "person" && e.actor.id !== own && !e.data.catch_up
    && (e.data.kind === "shortage" || e.type === "stock.reported_out" || asked(r)) && e.chains.every((c) => ctx.core.get(c)?.actor.id !== own)).at(-1)?.event ?? null;
}
const isOfficer = (ctx, who, place) => { const p = ctx.rights.person(who); return !isAgent(who) && ctx.rights.ours(who) && p.ok && p.role === "district" && Boolean(ctx.directory.find("district", place)) && ctx.rights.may(who, ctx.actions.get(ACTION).policy_action, place).ok; };
const performer = (ctx, place) => { const to = ctx.directory.find("district", place); return { kind: "rule", id: DESK, name: "Campaign desk", role: to.role, place: to.place, reports_to: { role: to.role, place: to.place } }; };

/** Medicine and amount as they may go into the message, and what is left out. */
function details({ medicine, quantity }) {
  for (const [k, v] of Object.entries({ medicine, quantity })) if (v !== undefined && v !== null && (typeof v !== "string" || v.length > 60)) no("form", `"${k}" is a short text.`);
  const name = medicine && MEDICINES.find((m) => m.toLowerCase() === medicine.trim().toLowerCase()), amount = quantity && AMOUNT.exec(quantity.trim().toLowerCase())?.[0];
  return { medicine: name || null, quantity: amount || null, left_out: [...(medicine && !name ? ["medicine"] : []), ...(quantity && !amount ? ["quantity"] : [])] };
}
/** The fixed sentence for the warehouse, with medicine and amount if they were said. Nothing else that anybody said gets into it. */
function message(ctx, { place, again, medicine, quantity }) {
  const { text, language, native_read } = ctx.render({ pattern: again ? "desk-medicine-again" : "desk-medicine", place, facts: [], language: ctx.directory.find("warehouse", place).language });
  return { text: [text, medicine && `Medicine: ${medicine}.`, quantity && `Amount: ${quantity}.`].filter(Boolean).join(" "), language, native_read };
}

/** What would happen now, without writing anything. `basis`: the report behind it, if the call already names it. */
function look(ctx, who, body, basis) {
  const { place } = body ?? {};
  if (typeof place !== "string" || !ctx.directory.allPlaces().includes(place) || !ctx.rights.covers(who, place)) no("place", "That isn't a place in your area.");
  if (!isOfficer(ctx, who, place)) no("role", "Only the officer in charge can ask the warehouse. Please report what is missing, then they are asked.");
  const to = ctx.directory.find("warehouse", place); if (!to) no("role", "Nobody holds the warehouse for this place.");
  if (body.again !== undefined && typeof body.again !== "boolean") no("form", '"again" is true or false.');
  const said = details(body), all = requests(ctx, place), mine = all.findLast((a) => a.state === "waiting" && mayAnswer(ctx, a, who).ok), sim = simulated(ctx, to);
  if (mine) return { state: "waiting", place, to, a: mine, sim, yes: "own", left_out: [], loses: Boolean(said.medicine || said.quantity || said.left_out.length), hash: sha256(`waiting:${mine.id}:${currentHash(mine)}`) };
  const other = all.findLast((a) => a.state === "waiting"); if (other) no("waits", ctx.spokenLine(waitingLine(ctx, other), { place }));
  const last = all.findLast(went), report = basis ?? reportBy(ctx, who, place), x = { place, again: Boolean(last), ...said }, yes = report ? "own" : "above";
  return { state: last ? "already" : "free", place, to, last, report, sim, yes, ...said, message: message(ctx, x), hash: sha256(canonical({ place, of: last?.id ?? null, yes, medicine: said.medicine, quantity: said.quantity, to: to.id, holder: to.holder })) };
}

/** POST /api/warehouse/check: the read-back and the question in one, to be spoken as it stands. */
export function checkWarehouse(ctx, who, body, { campaign } = {}) {
  const x = look(ctx, who, body), say = (id, v) => ctx.spokenLine(id, { place: x.place, ...v }), parts = [];
  if (x.state === "waiting") parts.push(say(x.loses ? "own_waits_as_is" : "own_waits"));
  else {
    if (x.yes === "above") { const d = checkByHand(ctx, who, byHand(x), { campaign }); if (!["ask", "act"].includes(d.level)) no("refused", d.reason); }
    if (x.left_out.includes("medicine")) parts.push(say("own_no_medicine")); if (x.left_out.includes("quantity")) parts.push(say("own_no_quantity"));
    if (x.yes === "above") parts.push(say("own_above"));
    const what = [x.quantity, x.medicine].filter(Boolean).join(" of "); if (x.last) parts.push(say("own_asked", { ago_ms: ctx.realNow() - sentAt(x.last) }));
    parts.push(x.last ? (what ? say("own_again_details", { details: what }) : say("own_again")) : what ? say("own_ask_details", { details: what }) : say("ask_stock"));
  }
  if (x.sim) parts.splice(-1, 0, say("simulated"));
  return { state: x.state, question: parts.join(" "), contents_hash: x.hash, yes: x.yes, left_out: x.left_out };
}
const byHand = (x) => ({ action: ACTION, place: x.place, to: { role: x.to.role, place: x.to.place }, text: x.message.text });

/** The officer's clear yes. Proposal, question and yes are stored in one step, or nothing is. -> { id, state, say, yes } */
export function askWarehouse(ctx, who, body, { campaign, report } = {}) {
  const { key, by, again, contents_hash } = body ?? {};
  if (typeof key !== "string" || !/^[\w.:-]{8,100}$/.test(key)) no("form", '"key" has 8 to 100 letters and digits.');
  if (!ANSWERED_BY.includes(by)) no("form", '"by" is voice, button or typed.');
  const id = personId(who), at = `wanted:${id}:${key}`;
  const whole = ctx.core.trustworthy(); // before the transaction: it reads the whole log
  return ctx.tx(() => {
    const had = ctx.core.read({ type: TYPE, run: ctx.core.now().run, latest: true, limit: 5000 }).find((e) => e.key === at);
    if (had) return had.data.contents_hash === contents_hash && had.place === body.place ? told(ctx, had.data.action_id, had.place) : no("key", "Something else was already asked under this key.");
    if (!whole.ok || ctx.mode() === "stopped") no("stopped", "The engine is stopped, so nothing can go out.");
    const x = look(ctx, who, body, report);
    if (x.state === "already" && again !== true) no("already", ctx.spokenLine("own_asked", { place: x.place, ago_ms: ctx.realNow() - sentAt(x.last) }));
    if (contents_hash !== x.hash) no("changed", "Something has changed since you were asked. Please ask again.");
    const act = x.a?.id ?? `act_${sha256(at).slice(0, 24)}`, me = performer(ctx, x.place), role = ctx.rights.person(who).role;
    const extra = x.state === "already" ? { repeat: true, repeat_of: x.last.id } : {}, cause = x.a?.asked ?? x.report;
    if (x.yes === "above") { // their own proposal: the next one up says yes
      const p = proposeByHand(ctx, who, { ...byHand(x), key }, { campaign, extra }); if (p.state !== "waiting") no("refused", p.reason);
      wanted(p.action_id, [ctx.ledger.action(p.action_id).asked.id]); return told(ctx, p.action_id, x.place);
    }
    const made = wanted(act, [cause.id]);
    if (!x.a) propose(ctx, { id: act, x, me, extra, made });
    const a = ctx.ledger.action(act), done = answer(ctx, { asked: act, who, yes: true, contents_hash: currentHash(a) });
    if (done?.type !== "action.approved") no("refused", done?.data.reason ?? "This request can't be answered.");
    return told(ctx, act, x.place);

    function wanted(action_id, causes) {
      return ctx.emit(TYPE, { causes, key: at, place: x.place, actor: { kind: "person", id, role }, data: { action_id, wanted_by: { role, role_label: ctx.directory.label(role), place: me.place }, by: performerData(me), via: by, contents_hash, ...extra, ...(x.medicine && { medicine: x.medicine }), ...(x.quantity && { quantity: x.quantity }) } });
    }
  });
}
/** The desk's own proposal, resting on somebody's report. It has to end as a question to the officer; anything else is refused and nothing is stored. */
function propose(ctx, { id, x, me, extra, made }) {
  const def = ctx.actions.get(ACTION), open = unconfirmed(ctx, [x.report]), m = open ? { ...x.message, ...withSentence(ctx, x.message, "not-confirmed", x.message.language) } : x.message, input = { to: { role: x.to.role, place: x.to.place }, place: x.place, text: m.text };
  const d = decide(ctx, { action: ACTION, input, to: x.to, performer: me, entry: { level: "act" }, place: x.place, campaign: made.campaign, untrusted: true, ownText: true });
  if (d.level !== "ask") no("refused", d.why);
  const hit = reached(ctx, { performer: me, place: x.place, chains: made.chains, to: x.to }); if (hit) no("limit", limitText(hit));
  record(ctx, { id, def, d, data: { ...contents(ctx, { id, action: ACTION, def, to: x.to, input, place: x.place, performer: me, rendered: m, unconfirmed: open }), ...extra }, performer: me, rule: null, causes: [made.id], unlimited: true, extra: { list: "desk" } });
}
function told(ctx, id, place) {
  const a = ctx.ledger.action(id), state = stateOf(a), above = a.proposed.actor.kind === "person" && state === "waiting", sim = simulated(ctx, ctx.directory.find("warehouse", place));
  const say = above ? ["own_told_above"] : ["approved", "done"].includes(state) ? ["own_told", ...(sim ? ["simulated"] : [])] : [`said_${state}`];
  return { id, state, say: say.map((k) => ctx.spokenLine(k, { place, ago_ms: 0 })).join(" ") };
}

/** GET /api/warehouse: what this person may do, and how the requests in their area stand. No text of a message, nobody's id or name. */
export function warehouseFor(ctx, who) {
  const person = ctx.rights.person(who); if (!person.ok || !ctx.rights.ours(who)) return { on: true, answered_by: ANSWERED_BY, may: "no", simulated: true, places: [] };
  const all = ctx.directory.allPlaces(), leaves = all.filter((p) => !all.some((q) => q.startsWith(`${p}/`)) && ctx.rights.covers(who, p));
  const may = person.role === "district" ? (leaves.some((p) => isOfficer(ctx, who, p)) ? "ask" : "no") : person.role === "supervisor" ? "report" : "no";
  const places = leaves.map((place) => {
    const list = requests(ctx, place).reverse(), last = list[0], to = ctx.directory.find("warehouse", place), state = last ? stateOf(last) : "none";
    const say = [ctx.spokenLine(state === "waiting" ? waitingLine(ctx, last) : `said_${state}`, { place, ago_ms: last ? ctx.realNow() - Date.parse((last.approved ?? last.end ?? last.asked).recorded_at) : 0 }), ...(["approved", "done"].includes(state) && simulated(ctx, to) ? [ctx.spokenLine("simulated", {})] : [])].join(" ");
    return { place, state, ...(may === "ask" && { yes: last?.state === "waiting" ? (mayAnswer(ctx, last, who).ok ? "own" : "above") : reportBy(ctx, who, place) ? "own" : "above" }), say, requests: list.map((a) => {
      const said = a.approved ?? (a.end?.data.yes !== undefined ? a.end : null);
      return { state: stateOf(a), asked_at: a.asked.recorded_at, approved_at: a.approved?.recorded_at ?? null, done_at: a.end?.type === "action.done" ? a.end.recorded_at : null, by_role: said?.data.by?.role_label ?? null, repeat: a.proposed.data.repeat === true };
    }) };
  });
  return { on: true, answered_by: ANSWERED_BY, may, simulated: leaves.every((p) => simulated(ctx, ctx.directory.find("warehouse", p))), places: may === "no" ? places.filter((p) => p.requests.length) : places };
}

/** The step of a call that nobody had proposed yet: what the officer's yes stands for right now, or null when it is no longer possible. */
export function deskStep(ctx, who, { place, reports }) {
  try { const x = look(ctx, who, { place }, shortageIn(ctx, who, place, reports)); return { contents_hash: x.hash, label: ctx.actions.get(ACTION).label, ...(x.last && { again: true }) }; } catch (e) { if (e.plain) return null; throw e; }
}
export const answerDesk = (ctx, who, { place, reports, key, by, contents_hash }) => askWarehouse(ctx, who, { place, key, by, contents_hash, again: true }, { report: shortageIn(ctx, who, place, reports) });
const shortageIn = (ctx, who, place, ids) => ids.map((id) => ctx.core.get(id)).filter((e) => e?.place === place && e.actor.id !== personId(who)).at(-1);
