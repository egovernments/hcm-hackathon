// Reports by call, collected for the officer in charge ("Reports by call" in ../README.md): when enough different people have called from one district, the engine rings its officer once.
// Only the channel `call` counts, and only while the engine has a call line (ENGINE_CALLS). It changes nothing about what else follows from a report: a sign of illness goes out at once by its own rule.
// Everything is worked out from the log each second, so it doesn't matter where the engine was interrupted.
import { decide } from "./levels.mjs";
import { contents, isUntrusted, performerData, record, wrote } from "./propose.mjs";
import { waitsFor } from "./answers.mjs";
import { unconfirmed } from "./calls.mjs";
import { placeAt } from "./places.mjs";
import { placeName } from "./texts.mjs";
import { offerFor } from "./warehouse.mjs";

const MINUTE = 60_000;
/** Real time. What nobody was rung about for this long is no news any more; the ordinary rules have told somebody long ago. */
const OLDEST = 30 * MINUTE;
/** So long a call waits for what the rules make of its reports: the request for medicine should be there when the officer is asked about it. */
const WAIT = 20_000;
/** A call that never got an end in the log doesn't block the next one for ever: 5 minutes of ringing, 10 of talking, and some more. */
const LOST = 16 * MINUTE;
/** The log takes 16 kB for an event and 50 causes. */
const MOST = 200, CAUSES = 50;

export const callId = (collected) => `act_call_${collected.id}`;
const missedId = (a) => `${a.id}~missed`;
const real = (e) => Date.parse(e.recorded_at);

/** About once a second. */
export function collectCalls(ctx) {
  if (!ctx.collecting || ctx.mode() === "stopped") return;
  const run = ctx.core.now().run, { reports, collected } = ctx.ledger.calls(), mine = collected.filter((c) => c.run === run);
  for (const c of mine) tellMissed(ctx, c);
  const told = new Set(mine.flatMap((c) => c.data.reports)), now = ctx.realNow();
  const open = reports.filter((e) => e.run === run && !e.data.catch_up && !told.has(e.id) && now - real(e) < OLDEST && !ctx.ledger.reports().get(e.id)?.why);
  for (const [place, list] of Map.groupBy(open, (e) => placeAt(e.place, "district"))) {
    const to = place && ctx.directory.find("district", place); if (!to) continue;
    if (mine.some((c) => c.place === place && isOpen(ctx, c))) continue; // one call at a time; what comes meanwhile makes the next one
    const others = list.filter((e) => !wrote(e, to)); // what the officer reported themself is no news to them
    if (!enough(others, ctx.collecting) || !others.every((e) => settled(ctx, e))) continue;
    try { ctx.tx(() => ring(ctx, { place, to, events: others.slice(-MOST) })); } catch (e) { ctx.problem(`The reports by call from ${place} couldn't be collected: ${e.message}`); } // the other districts get their turn
  }
}
/** Enough different callers within the minutes before one of the reports. */
const enough = (list, { callers, minutes }) => list.some((last) => new Set(list.filter((e) => real(e) <= real(last) && real(last) - real(e) <= minutes * MINUTE).map((e) => e.actor.id)).size >= callers);
/** The rules are done with it, or have had long enough. */
const settled = (ctx, e) => ctx.realNow() - real(e) >= WAIT || (ctx.lookedAt >= e.seq && ctx.ledger.reports().get(e.id).matches.every((m) => m.handled));
function isOpen(ctx, collected) {
  const a = ctx.ledger.action(callId(collected));
  return Boolean(a) && !a.call && ["proposed", "waiting", "approved", "started", "done", "unsure"].includes(a.state) && ctx.realNow() - real(a.started ?? a.asked ?? a.proposed) < LOST;
}

/** Inside a transaction: the collection, and the call that follows from it. */
function ring(ctx, { place, to, events }) {
  const data = ctx.core.callReport({ place, ids: events.map((e) => e.id) }).reports, step = stepFor(ctx, to, data);
  const said = words(ctx, { area: place, reports: data, step: step && { action: step.action, place: step.place, ...(step.again && { again: { ago_ms: step.ago_ms } }) }, now: ctx.core.now().at, timeZone: ctx.timeZone });
  const performer = { kind: "rule", id: "calls-collected", name: "Reports by call", role: "district", place, reports_to: { role: to.role, place: to.place } };
  const { ago_ms, ...kept } = step ?? {}, extra = said.spoken ? { question: said.question, step: step && kept } : {}, campaign = events.at(-1).campaign, about_health = data.some((r) => r.kind === "health");
  const collected = ctx.emit("call.collected", { causes: causesOf(events), key: `collected:${place}:${events.at(-1).id}`, place, campaign, actor: { kind: "rule", id: performer.id }, data: { by: performerData(performer), to: { role: to.role, role_label: to.role_label, place: to.place }, reports: events.map((e) => e.id), text: said.text, ...extra } });
  // The officer in charge is told without a yes; what they are asked for in the call still needs theirs.
  tell(ctx, { ...(said.spoken ? { id: callId(collected), action: "call.staff" } : { id: `${callId(collected)}~written`, action: "message.staff" }), to, performer, place, campaign, text: said.text, causes: [collected], ourPage: true, extra: { ...extra, ...(about_health && { about_health }) } });
}
/** The words of the call. If they can't be made, the officer gets a message that names only the number, so that nothing is lost. */
function words(ctx, about) {
  try { return { ...ctx.spokenReport(about), spoken: true }; }
  catch (e) { ctx.problem(`The words of a call couldn't be made: ${e.message}`); return { spoken: false, text: `Reports by call from ${placeName(about.area)}: ${about.reports.length}. They couldn't be read out to you. Please read them in Campaign live.` }; }
}
/** At most 50 causes. What isn't confirmed comes first, so that the mark is never lost. */
const causesOf = (events) => [...events].sort((a, b) => (b.data.confirmed === false) - (a.data.confirmed === false)).slice(0, CAUSES).map((e) => e.id);

/** The one step the officer is asked about: the newest request for medicine for a place in this report that waits for their yes. If there is none, the desk offers to ask the warehouse, or to ask it again (warehouse.mjs); nothing is proposed before their yes. */
function stepFor(ctx, to, reports) {
  const short = new Set(reports.filter((r) => r.kind === "shortage").map((r) => r.place)), officer = ctx.rights.claimsFor({ id: "officer", role: to.role, place: to.place });
  const a = ctx.ledger.actions().filter((x) => x.state === "waiting" && x.run === ctx.core.now().run && x.proposed.data.action === "stock.request" && short.has(x.proposed.place) && isFor(waitsFor(ctx, x), to)).at(-1);
  if (a && ctx.rights.covers(officer, a.proposed.place)) return { asked: a.asked.id, action: "stock.request", place: a.proposed.place };
  const offers = [...short].reverse().map((p) => offerFor(ctx, p)).filter(Boolean);
  return offers.find((o) => !o.again) ?? offers[0] ?? null;
}
const isFor = (x, to) => Boolean(x) && x.role === to.role && x.place === to.place;

/** Nobody picked up, or the line itself failed: the same words once as a message. Not when they picked up and hung up: then they heard it, and the request still waits on the page. */
function tellMissed(ctx, collected) {
  const a = ctx.ledger.action(callId(collected)); if (!a || ctx.ledger.action(missedId(a))) return;
  const why = a.call?.type === "call.missed" ? a.call : !a.call && a.end?.type === "action.failed" ? a.end : null; if (!why) return;
  const { to: post, text, place, about_health } = a.proposed.data, to = ctx.directory.find(post.role, post.place), by = collected.data.by; if (!to) return;
  ctx.tx(() => tell(ctx, { id: missedId(a), action: "message.staff", to, performer: { ...by, kind: "rule", name: by.agent_name }, place, campaign: collected.campaign, text, causes: [collected, why], unlimited: true, extra: { missed_call: a.id, ...(about_health && { about_health }) } }));
}

/** One action of this rule, through the same door as every other. */
function tell(ctx, { id, action, to, performer, place, campaign, text, causes, ourPage = false, unlimited = false, extra }) {
  const def = ctx.actions.get(action), input = { to: { role: to.role, place: to.place }, place, text };
  const d = decide(ctx, { ourPage, action, input, to, performer, entry: { level: "act" }, place, campaign, untrusted: causes.some(isUntrusted), ownText: true });
  return record(ctx, { id, def, d, data: contents(ctx, { id, action, def, to, input, place, performer, by: performer, unconfirmed: unconfirmed(ctx, causes) }), performer, rule: null, causes: causes.map((e) => e.id), unlimited, extra });
}
