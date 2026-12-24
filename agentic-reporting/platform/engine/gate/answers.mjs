// What people answer: yes or no to a request, what became of an unsure action, and "ask again".
// Checking and writing are one step, so two answers at the same moment can't both count.
import { decide, rank } from "./levels.mjs";
import { evaluate, verdict } from "./handle.mjs";
import { reached } from "./limits.mjs";
import { entriesOf } from "./rules.mjs";
import { expiry, hashOf, performerOf, proposeInside, readerOf, targetOf } from "./propose.mjs";
import { isAgent, personId } from "./rights.mjs";
import { proposerOf } from "./byhand.mjs";
import { startInside } from "./deliver.mjs";

export const RESULTS = ["arrived", "not_arrived", "unknown"];
/** An action by the id of any of its events, or by its own id. */
export const find = (ctx, id) => { const key = typeof id === "object" ? id?.id : id; return ctx.ledger.action(key) ?? ctx.ledger.action(ctx.core.get(String(key))?.data.action_id); };
/** The hash of what was asked or started, as the page got it. */
export const currentHash = (a) => a.last?.data.contents_hash ?? hashOf(a.proposed.data, null);
export const waitsFor = (ctx, a) => a.last?.data.waits_for ?? bossOf(ctx, a);
function bossOf(ctx, a) {
  const m = ctx.ledger.match(a.proposed.cause)?.event, limit = !m && ctx.core.get(a.proposed.cause);
  const p = m ? performerOf(ctx, ctx.rules.get(m.data.rule) ?? {}, m, a.proposed.data.by) : proposerOf(ctx, a) ?? limit?.data.by;
  const b = p?.reports_to && ctx.directory.find(p.reports_to.role, p.reports_to.place);
  return b && { role: b.role, role_label: b.role_label, place: b.place };
}

/** May this person answer this one? { ok, code, text }. Asked for the page's button and again when the answer comes. */
export function mayAnswer(ctx, a, who) {
  const no = (code, text) => ({ ok: false, code, text }), person = ctx.rights.person(who), want = waitsFor(ctx, a);
  if (isAgent(who) || ctx.agents.some((x) => x.id === personId(who))) return no("role", "Only a person can answer.");
  if (!person.ok) return no("role", person.text);
  if (a.proposed.actor.kind === "person" && a.proposed.actor.id === personId(who)) return no("own", "You proposed this yourself, so somebody else has to answer.");
  if (!ctx.rights.covers(who, a.proposed.place)) return no("area", "This is outside your area.");
  if (!want || person.role !== want.role || !ctx.rights.covers(who, want.place)) return no("role", "This waits for somebody else.");
  const can = ctx.rights.may(who, ctx.actions.get(a.proposed.data.action)?.policy_action, want.place, a.proposed.campaign);
  if (!can.ok) return no("role", can.text);
  if (a.proposed.chains.some((c) => { const first = ctx.core.get(c); return first?.actor.kind === "person" && first.actor.id === personId(who); })) return no("own", "Your own message started this, so somebody else has to answer.");
  return { ok: true };
}

const by = (ctx, who, a) => { const p = ctx.rights.person(who); return { actor: { kind: "person", id: personId(who) || "unknown", ...(p.ok && { role: p.role }) }, who: p.ok ? { role: p.role, role_label: ctx.directory.label(p.role), place: waitsFor(ctx, a)?.place ?? null } : null }; };
function refuse(ctx, a, who, code, reason) {
  const { actor, who: person } = by(ctx, who, a);
  return ctx.emit("answer.refused", { causes: [(a.last ?? a.end ?? a.proposed).id], key: `answer:${a.id}:${actor.id}:${code}:${a.state}`, place: a.proposed.place, actor, data: { action_id: a.id, code, reason, by: person } });
}
const decision = (a) => a.approved ?? (["action.rejected", "action.refused"].includes(a.end?.type) && a.end.data.yes !== undefined ? a.end : null);

/** -> action.approved, action.rejected, action.refused (the situation has changed) or answer.refused with data.code; null for an unknown request. */
export function answer(ctx, { asked, who, yes, contents_hash }) {
  return ctx.tx(() => {
    const a = find(ctx, asked); if (!a?.asked) return null;
    const no = (code, text) => refuse(ctx, a, who, code, text);
    const can = mayAnswer(ctx, a, who); if (!can.ok) return no(can.code, can.text);
    if (typeof yes !== "boolean") return no("form", "The answer is yes or no.");
    const { actor, who: person } = by(ctx, who, a), first = decision(a);
    if (first && first.actor.id === actor.id && first.data.yes === yes && contents_hash === a.last.data.contents_hash) return first;
    if (a.state !== "waiting") return no(a.state === "expired" ? "expired" : "answered", "This request is no longer open.");
    if (a.run !== ctx.core.now().run || Date.parse(a.last.data.expires_at) <= ctx.realNow()) return no("expired", "The time for an answer is over.");
    if (contents_hash !== a.last.data.contents_hash) return no("changed", "The request has changed since it was shown. Please read it again.");
    const write = (type, data) => ctx.emit(type, { causes: [a.last.id], key: `decision:${a.id}`, place: a.proposed.place, actor, data: { ...plain(a), by: person, yes, contents_hash, ...data } });
    if (!yes) return write("action.rejected");
    return approve(ctx, a, { no, write });
  });
}
const plain = (a) => { const { list, position, facts_used, ...d } = a.proposed.data; return d; };

function approve(ctx, a, { no, write }) {
  const mode = ctx.mode(); if (mode === "stopped") return no("stopped", "The engine is stopped. The request stays open.");
  if (mode === "log_only") return no("mode", "The engine only writes down what it would do. The request stays open.");
  const p = a.proposed.data, m = ctx.ledger.match(a.proposed.cause)?.event, rule = m && ctx.rules.get(m.data.rule), def = ctx.actions.get(p.action), to = p.to && ctx.directory.find(p.to.role, p.to.place);
  // A collected message has no match: it follows from the limit, and its text is the gate's own.
  const hand = proposerOf(ctx, a), held = !m && !hand && ctx.core.get(a.proposed.cause).data.by, performer = hand ? hand : held ? { ...held, kind: "rule", name: held.agent_name } : rule && performerOf(ctx, rule, m, p.by);
  const now = { ...p, to, connector: def?.connector === "recipient" ? to?.channel : def?.connector };
  if (hashOf(now, a.last.data.expires_at) !== a.last.data.contents_hash) return write("action.refused", { reason: "The contents have changed since the question was asked.", changed: [] });
  const entry = hand ? null : held ? { level: "act" } : entriesOf(rule, p.list).find((e) => e.do === p.action && (!def.reaches || readerOf(ctx, rule, m, targetOf(ctx, e, performer, m.place), p.list)?.id === to?.id));
  const input = { ...(p.to && { to: { role: p.to.role, place: p.to.place } }), place: p.place, text: p.text, ...Object.fromEntries(p.fields.map((f) => [f.key, f.value])) };
  const d = decide(ctx, { byHand: Boolean(hand), action: p.action, input, to, performer, entry, place: p.place, campaign: a.proposed.campaign, untrusted: a.proposed.based_on_untrusted, facts: p.facts, facts_used: p.facts_used, ownText: held || hand || p.list !== "actions" || Boolean(p.pattern), freeText: p.by.kind === "agent" && p.list === "actions" && !p.pattern });
  if (rank(d.level) < rank("ask")) return write("action.refused", { reason: `This is no longer allowed. ${d.why}`, decided_by: d.decided_by, changed: [] });

  const event = m && ctx.core.get(m.data.event), v = m && verdict(ctx, rule, { place: m.place, event });
  const over = held || hand ? false : p.list === "actions" ? v.verdict !== "yes" : Boolean(rule.check?.length) && v.verdict === "yes";
  if (over) {
    const done = write("action.refused", { reason: "The situation has changed.", decided_by: "rule", changed: v.facts });
    if (p.list === "if_unsure") evaluate(ctx, rule, event, m.place, { afresh: a.id });
    return done;
  }
  const full = reached(ctx, { performer, rule, place: p.place, chains: [], to, own: a.id }, { only: "person" });
  // It isn't left open: others would join it and get no further. Whoever still needs it reports it again.
  if (full) return write("action.refused", { reason: `${full.reason} So this can't go out, and the request is closed.${m?.data.report ? " A new report leads to a new request." : ""}`, decided_by: "limit", changed: [] });
  const yes = write("action.approved");
  startInside(ctx, a.id, { ...plain(a), level: "act", decided_by: d.decided_by, reason: "A person said yes.", levels: d.levels }, [yes.id]);
  return yes;
}

/** What a person found out about an unsure action -> action.settled or answer.refused */
export function settle(ctx, { asked, who, result }) {
  return ctx.tx(() => {
    const a = find(ctx, asked); if (a?.end?.type !== "action.unsure") return null;
    const can = mayAnswer(ctx, a, who); if (!can.ok) return refuse(ctx, a, who, can.code, can.text);
    if (!RESULTS.includes(result)) return refuse(ctx, a, who, "form", "Please say whether it arrived, didn't arrive, or that you don't know.");
    const { actor, who: person } = by(ctx, who, a);
    if (a.settled) return a.settled.actor.id === actor.id && a.settled.data.result === result ? a.settled : refuse(ctx, a, who, "answered", "Somebody has already said what became of it.");
    return ctx.emit("action.settled", { causes: [a.end.id], key: `settled:${a.id}`, place: a.proposed.place, actor, data: { ...plain(a), by: person, result } });
  });
}
/** "It didn't arrive, ask again": a new request in the same agent's name, through the same door. -> its first event, or answer.refused */
export function askAgain(ctx, { asked, who, contents_hash }) {
  return ctx.tx(() => {
    const a = find(ctx, asked); if (!a) return null;
    const no = (code, text) => refuse(ctx, a, who, code, text), can = mayAnswer(ctx, a, who);
    if (!can.ok) return no(can.code, can.text);
    if (a.settled?.data.result !== "not_arrived") return no("answered", "Only something that didn't arrive can be asked for again.");
    if (contents_hash !== currentHash(a)) return no("changed", "The request has changed since it was shown. Please read it again.");
    if (a.next) { const n = ctx.ledger.action(a.next); return n.asked ?? n.end; }
    const match = ctx.ledger.match(a.proposed.cause), p = a.proposed.data;
    if (p.proposed_by) return no("answered", "A person proposed this by hand. They can propose it again.");
    if (!match || a.run !== ctx.core.now().run) return no("expired", "This belongs to an earlier replay.");
    if (ctx.mode() === "stopped") return no("stopped", "The engine is stopped.");
    return proposeInside(ctx, { action: p.action, input: { ...(p.to && { to: { role: p.to.role, place: p.to.place } }), text: p.text }, by: p.by, match, callerLevel: "ask", list: p.list, facts: p.facts, facts_used: p.facts_used, position: p.position, again_of: a.id, rendered: p.pattern && { text: p.text, pattern: p.pattern, language: p.lang, native_read: p.native_read } }).event;
  });
}

/** Requests whose time is over: one level up, once; then they expire. Silence is never a yes. */
export function watchTime(ctx) {
  for (const a of ctx.ledger.actions()) if (a.state === "waiting") {
    const old = a.run !== ctx.core.now().run;
    if (!old && Date.parse(a.last.data.expires_at) > ctx.realNow()) continue;
    ctx.tx(() => {
      const up = !old && a.last.type !== "action.escalated" && ctx.directory.up(a.last.data.waits_for), at = { causes: [a.last.id], place: a.proposed.place };
      if (!up) { ctx.emit("action.expired", { ...at, key: `decision:${a.id}`, data: { ...plain(a), reason: old ? "The replay started again." : "Nobody answered in time." } }); return; }
      const expires_at = expiry(ctx, ctx.actions.get(a.proposed.data.action));
      ctx.emit("action.escalated", { ...at, key: `escalated:${a.id}`, data: { ...plain(a), waits_for: { role: up.role, role_label: up.role_label, place: up.place }, expires_at, contents_hash: hashOf(a.proposed.data, expires_at) } });
    });
  }
}
