// Requests and reports as the pages get them (ui/dev/API.md). Only what the person's area allows.
import { isAgent, personId } from "./rights.mjs";
import { answerOf, wrote } from "./propose.mjs";
import { currentHash, mayAnswer, waitsFor } from "./answers.mjs";

const STATES = { waiting: "waiting", approved: "approved", started: "approved", done: "approved", failed: "approved", rejected: "rejected", expired: "expired", refused: "refused", unsure: "waiting", settled: "settled" };
const isRequest = (a) => a.asked || a.end?.type === "action.unsure";

export function requestOf(ctx, a, who) {
  const p = a.proposed.data, unsure = a.end?.type === "action.unsure", def = ctx.actions.get(p.action), state = STATES[a.state], open = state === "waiting";
  const said = unsure ? a.settled : a.approved ?? (a.end?.data.yes !== undefined ? a.end : null);
  return {
    id: (unsure ? a.end : a.asked).id, action_id: a.id, kind: unsure ? "unsure" : "ask", state, chain: a.proposed.chain,
    asked_at: (unsure ? a.end : a.asked).at, expires_at: unsure ? null : a.last.data.expires_at,
    action: { id: p.action, label: p.label, connector: p.connector, audience: def?.audience, reversible: def?.reversible },
    by: p.proposed_by ? { person: true, ...p.proposed_by } : { name: p.agent_name }, to: p.to && { role: p.to.role, role_label: p.to.role_label, place: p.to.place }, place: p.place, text: p.text, lang: p.lang, native_read: p.native_read, fields: p.fields,
    reason: unsure ? a.end.data.reason : whyAsked(ctx, a),
    facts: p.facts, based_on_untrusted: a.proposed.based_on_untrusted, ...(p.unconfirmed && { unconfirmed: true }), contents_hash: currentHash(a),
    can_answer: open && mayAnswer(ctx, a, who).ok, waits_for: open ? waitsFor(ctx, a) : null,
    answer: said && { ...(unsure ? { result: said.data.result } : { yes: said.data.yes }), by: said.data.by, at: said.at, ...(said.data.changed && { changed: said.data.changed, reason: said.data.reason }) },
    ...(p.again_of && { again_of: p.again_of }), ...(a.next && { asked_again: a.next }),
  };
}
/** What the agent found, in the gate's own sentence; without that, why the rule fits, with its figures. */
function whyAsked(ctx, a) {
  const m = ctx.ledger.match(a.proposed.cause)?.event; if (!m) return a.asked.data.reason;
  return (a.proposed.data.list === "actions" && answerOf(ctx, m)?.data.finding) || m.data.reason;
}
/** { items: open ones, oldest first; answered: the latest ten } */
export function waiting(ctx, who) {
  if (!ctx.rights.person(who).ok) return { items: [], answered: [] };
  const run = ctx.core.now().run, mine = ctx.ledger.actions().filter((a) => a.run === run && isRequest(a) && ctx.rights.covers(who, a.proposed.place));
  const time = (a) => (a.settled ?? a.approved ?? a.end).seq, open = (a) => STATES[a.state] === "waiting";
  return { items: mine.filter(open).map((a) => requestOf(ctx, a, who)), answered: mine.filter((a) => !open(a)).sort((a, b) => time(b) - time(a)).slice(0, 10).map((a) => requestOf(ctx, a, who)) };
}

/** What this person should read of a report, or null. Whoever asked by hand reads the answer, whatever was judged about it, while they may still see the place and the campaign; everybody else as if the engine had asked. */
function toRead(ctx, r, who) {
  const p = ctx.rights.person(who); if (!p.ok || !ctx.rights.covers(who, r.event.place)) return null;
  const asker = askerOf(ctx, r); if (asker === undefined || asker !== personId(who) || (r.event.campaign && !p.campaigns.includes(r.event.campaign))) return byDuty(ctx, r, who, p);
  if (r.event.actor.id === asker) return null; // their own answer
  const duty = byDuty(ctx, r, who, p); if (duty?.health) return duty; // a clear sign whose message didn't arrive keeps its mark
  return { event: r.event, why: r.why ?? (r.unclear ? "unclear" : "answer"), responsible: { role: p.role, role_label: ctx.directory.label(p.role), place: areaOf(p) } };
}
/** Why this person should read a report: nothing acted on it (stopped, jump), a judge said no and they are the boss who was told, or no rule got it to anybody (nobody). */
function byDuty(ctx, r, who, p) {
  // Who should read it. With nobody in that role, everybody who may see the place gets it.
  const boss = ctx.directory.find("district", ctx.placeOf("event.district", r.event.place)), responsible = boss && { role: boss.role, role_label: boss.role_label, place: boss.place };
  const isOne = (x) => p.role === x.role && ctx.rights.covers(who, x.place);
  const health = healthUnheard(ctx, r) && { health: true };
  if (r.why) return { event: r.event, why: r.why, responsible };
  // Whoever is responsible wrote it: what isn't clear stands here for the next boss up, and for them only if there is none; anything else they know, and it is in the story.
  const own = wrote(r.event, boss), up = boss && ctx.directory.up(boss);
  const reader = isAnswer(ctx, r) ? (own ? up : boss) : null;
  if (reader && !health && !toldOf(ctx, r, reader)) return isOne(reader) ? { event: r.event, why: r.unclear ? "unclear" : "answer", ...(r.unclear && { text: "Not clear whether it is about a child's health." }), responsible: { role: reader.role, role_label: reader.role_label, place: reader.place } } : null;
  if (r.unclear && r.event.type !== "reply.received" && answered(ctx, r)) return null; // an answer goes only by their own "Seen"
  const reply = r.unclear && r.event.type === "reply.received"; // to be read, but no open question about somebody's health: that would undo the answer
  if (r.unclear || (own && r.unchecked)) return (own && up ? isOne(up) : isOne(boss) || (up && isOne(up) && !(reply && wrote(r.event, up)))) ? { event: r.event, why: "unclear", text: "Not clear whether it is about a child's health.", responsible: own && up ? { role: up.role, role_label: up.role_label, place: up.place } : responsible, ...(!reply && { health: true }) } : null;
  // The message was for the next boss up when the boss wrote the report (57). If it didn't arrive, it stands at the top for them, not for the one who wrote it.
  if (health && own && up) return isOne(up) ? { event: r.event, why: "nobody", responsible: { role: up.role, role_label: up.role_label, place: up.place }, ...health } : null;
  if (health) return !boss || isOne(boss) ? { event: r.event, why: "nobody", responsible, ...health } : null;
  const told = r.told?.data.told;
  if (told) return isOne(told) ? { event: r.event, why: "told", text: r.told.data.text, responsible: told } : null;
  if (own && r.event.type === "reply.received") return null;
  return unheard(ctx, r) && (!boss || isOne(boss)) ? { event: r.event, why: "nobody", responsible } : null;
}
/** The person who was asked about somebody's health has answered. Whatever the judge says about the answer, the other one reads it: a wrong "no" may not leave it with nobody (CONTRACT.md, 57). */
const isHealthMessage = (ctx, id) => ctx.ledger.action(id)?.proposed.data.health === true;
const isAnswer = (ctx, r) => r.event.type === "reply.received" && r.event.data.asked === true && isHealthMessage(ctx, r.event.data.action_id);
/** A clear sign in the answer went to them as a message of its own. */
const toldOf = (ctx, r, reader) => r.matches.some((m) => m.actions.some((id) => { const a = ctx.ledger.action(id), d = a.proposed.data; return d.urgent && !d.own_answer && d.to?.id === reader.id && arrived(ctx, a); }));
/** Somebody was asked to read what isn't clear, and has answered since: the question is closed (CONTRACT.md, 57). An answer by anybody else closes nothing: `asked` stands on it from the sign-in, and the page goes by it, too. */
function answered(ctx, r) {
  const later = ctx.ledger.replies(r.event.chain).filter((e) => e.seq > r.event.seq && e.data.asked === true); if (!later.length) return false;
  const asked = r.matches.flatMap((m) => m.actions).map((id) => ctx.ledger.action(id)).filter((a) => a.proposed.data.urgent === "unclear" && a.started && a.state !== "failed"); // only messages about this very report
  return asked.some((a) => later.some((e) => e.data.action_id === a.id));
}
/** Told by another message about the same report: then it counts whether that one arrived. */
const arrived = (ctx, a) => a.proposed.data.own_answer || (a.started ? a.state !== "failed" : ["waiting", "rejected"].includes(a.state) || Boolean(a.end?.data.told_by && arrived(ctx, ctx.ledger.action(a.end.data.told_by))));
const reachedBy = (ctx, m) => m.actions.some((id) => arrived(ctx, ctx.ledger.action(id)));
/** A message about somebody's health was held back or didn't arrive, and no other one about it did. Whatever else was done about the report, somebody has to read it. */
function healthUnheard(ctx, r) {
  const all = r.matches.filter((m) => m.actions.some((id) => ctx.ledger.action(id).proposed.data.urgent === "health" || ctx.ledger.action(id).proposed.data.urgent === "unclear"));
  return all.length > 0 && !all.some((m) => reachedBy(ctx, m)) && !all.some((m) => m.actions.some((id) => ctx.ledger.action(id).state === "proposed"));
}
/** The last rule for every report: whatever the others did, did it reach somebody? Worked out from the log each time, so that no fault in a rule can get past it. */
function unheard(ctx, r) {
  if (r.unchecked) return true;
  if (r.proposal) return false; // whoever proposed something by hand was told at once what became of it
  const actions = (m) => m.actions.map((id) => ctx.ledger.action(id));
  const reached = (m) => reachedBy(ctx, m);
  const underWay = (m) => !m.handled || actions(m).some((a) => a.state === "proposed");
  if (r.matches.some(reached) || r.repeats.some((m) => reached(m) || underWay(m))) return false;
  if (r.matches.some(underWay)) return false;
  // Not looked at by the rules yet. After a minute that is no excuse any more.
  return r.matches.length > 0 || ctx.lookedAt >= r.event.seq || ctx.realNow() - Date.parse(r.event.recorded_at) > 60_000;
}
/** The person, not only their role and place, who wrote the message that this answers; undefined when the engine sent it by itself. */
const askerOf = (ctx, r) => { const a = r.event.type === "reply.received" && ctx.ledger.action(r.event.data.action_id)?.proposed; return a && a.data.proposed_by && a.actor.kind === "person" && a.actor.id ? a.actor.id : undefined; };
const areaOf = (p) => (p.places === "all" ? "*" : Object.values(p.places[0]).join("/"));
/** The mark that takes a report off this person's list. A report has one for everybody; an answer has one for each person, and nobody else's takes it from them. */
const seenFor = (r, who) => (r.event.type === "reply.received" ? r.seenBy.find((e) => e.actor.id === personId(who)) ?? null : r.seen);
/** Reports that wait to be read, until somebody they wait for marks them as seen. */
export function unseen(ctx, who) {
  const run = ctx.core.now().run;
  return { items: [...ctx.ledger.reports().values()].filter((r) => r.event.run === run && !seenFor(r, who)).map((r) => toRead(ctx, r, who)).filter(Boolean).sort((a, b) => Boolean(b.health) - Boolean(a.health)) }; // health first, otherwise oldest first
}
/** -> report.seen, the same one if it was seen already; null for unknown and foreign ones. */
export function markSeen(ctx, { id, who }) {
  return ctx.tx(() => {
    const r = ctx.ledger.reports().get(id), p = ctx.rights.person(who);
    const item = r && !isAgent(who) && toRead(ctx, r, who); if (!item) return null;
    const answer = r.event.type === "reply.received"; // two people can each mark the same answer; if it was only there to be read, that settles no question about somebody's health
    return seenFor(r, who) ?? ctx.emit("report.seen", { causes: [id], key: answer ? `seen:${id}:${personId(who)}` : `seen:${id}`, place: r.event.place, actor: { kind: "person", id: personId(who), role: p.role }, data: { report: id, ...(answer && !item.health && { read_only: true }), by: { role: p.role, role_label: ctx.directory.label(p.role), place: areaOf(p) } } });
  });
}
/** "I'm looking after this" for a story about somebody's health (CONTRACT.md, 56). A note by a person: it closes nothing, holds back no message, and works while the engine is stopped.
 *  -> { by, at }, or { error: not_found | role | taken, by?, at? }. Check and note in one step, so that of two people at the same moment only one has it. */
export function care(ctx, { chain, who, instead = false, personId }) {
  return ctx.tx(() => {
    const p = ctx.rights.person(who), run = ctx.core.now().run;
    const r = [...ctx.ledger.reports().values()].filter((x) => x.event.chain === chain && x.event.run === run && isHealth(ctx, x)).at(-1);
    if (!r || !p.ok || !ctx.rights.covers(who, r.event.place)) return { error: "not_found" };
    if (isAgent(who) || !bosses(ctx, r.event.place).some((x) => p.role === x.role && ctx.rights.covers(who, x.place))) return { error: "role" };
    const now = ctx.ledger.taken(chain), last = now.at(-1), as = (e) => ({ by: e.data.by, at: e.at });
    if (last?.actor.id === personId(who)) return as(last);
    if (last && !instead) return { error: "taken", ...as(last) };
    const by = { role: p.role, role_label: ctx.directory.label(p.role), place: p.places === "all" ? "*" : Object.values(p.places[0]).join("/") };
    return as(ctx.emit("report.taken", { causes: [r.event.id], key: `taken:${chain}:${now.length + 1}`, place: r.event.place, campaign: r.event.campaign, actor: { kind: "person", id: personId(who), role: p.role }, data: { report: r.event.id, by } }));
  });
}
const isHealth = (ctx, r) => r.event.type === "side_effect.reported" || Boolean((r.unclear && r.event.type !== "reply.received") || r.unchecked) || r.matches.some((m) => m.actions.some((id) => ctx.ledger.action(id).proposed.data.health));
/** The person responsible for a place, and everybody above them. */
function bosses(ctx, place) {
  const out = []; for (let x = ctx.directory.find("district", ctx.placeOf("event.district", place)); x && out.length < 10; x = ctx.directory.up(x)) out.push(x);
  return out;
}
