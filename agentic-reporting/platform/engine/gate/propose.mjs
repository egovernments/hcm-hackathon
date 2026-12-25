// The one door to every action. A proposal and what became of it are stored in one step; only then does a connector hear of it.
import { sha256 } from "./yaml.mjs";
import { canonical, freeText } from "../core/event.mjs";
import { inCall, aboutHealth, entriesOf, isWritten, patternsOf } from "./rules.mjs";
import { decide } from "./levels.mjs";
import { REASONS, URGENT, hourOf, reached } from "./limits.mjs";
import { limitText } from "./byhand.mjs";
import { tellFlood } from "./held.mjs";
import { factsFor } from "./facts.mjs";
import { EVERYWHERE } from "./places.mjs";
import { fill } from "./texts.mjs";
import { startInside } from "./deliver.mjs";
import { waitingFor } from "./waits.mjs";
import { unconfirmed, withSentence } from "./calls.mjs";

const OUTCOME = { never: "action.refused", log: "action.logged_only", alert: "action.alerted", ask: "action.asked", act: "action.started" };
export const NOBODY = "There is nobody who could give permission.";
const LABELS = { hours: ["Look again after", "hours"] };

/** Everything the approver's yes is about. */
export const hashOf = (d, expires_at) => sha256(canonical({ action: d.action, connector: d.connector, to: d.to && { role: d.to.role, place: d.to.place, holder: d.to.holder }, place: d.place, text: d.text, fields: d.fields, ...(d.unconfirmed && { unconfirmed: true }), expires_at }));
export const expiry = (ctx, def) => new Date(ctx.realNow() + (ctx.askExpiresSeconds ?? def.ask_expires_minutes * 60) * 1000).toISOString();
const who = (p) => p && { role: p.role, role_label: p.role_label, place: p.place };

/** With the model off nobody has looked for illness in what a person wrote. The ordinary message to the boss says so. */
const NOT_CHECKED = "not-checked-for-illness";
/** Was the health question about this event kept from the model, and why (CONTRACT.md, 66)? "health": a clear sign. "doubtful": its words aren't clearly about everyday matters. null: it wasn't kept back. */
export const keptBack = (ctx, { chain, run, data }, rule) => ctx.core.read({ type: "agent.failed", chain, run, limit: 5000 }).filter((x) => x.source === "agents" && x.data.for === data.event && x.data.rule === rule && x.data.purpose === "judge" && x.data.result === "kept_from_model").at(-1)?.data.sign ?? null;
/** A doubtful text gets a sentence of its own that doesn't speak of health: if every second message did, nobody would take it seriously any more. */
const DOUBTFUL = { "maybe-health": "nobody-checked" };
/** What the officer said in the desk's call is named as theirs (68). */
const IN_CALL = { "maybe-health": "maybe-health-in-call" };
const patternsFor = (ctx, rule, entry, m) => { const all = patternsOf(entry); if (rule.words && inCall(ctx.core.get(m.data.event))) return all.map((p) => IN_CALL[p] ?? p); return rule.words && all.some((p) => DOUBTFUL[p]) && keptBack(ctx, m, rule.id) === "doubtful" ? all.map((p) => DOUBTFUL[p] ?? p) : all; };
const saysUnchecked = (ctx, rule, m, def, to, performer) => def?.id === "message.staff" && !rule?.words && Boolean(ctx.ledger.reports().get(m.data.report)?.unchecked) && to?.role === performer?.reports_to.role && to.place === performer.reports_to.place;

/** From the outside: { action, input, by: { kind, id }, cause: id or event of the rule.matched, level?, position?, pattern?, parts? } -> { level, decided_by, event } */
export function propose(ctx, { action, input, by, cause, level, position, pattern, parts } = {}) {
  const match = ctx.ledger.match(cause?.id ?? cause);
  if (!match) throw Object.assign(new Error("A proposal needs the rule.matched event that led to it."), { code: "NO_MATCH" });
  if (match.event.run !== ctx.core.now().run) throw Object.assign(new Error("The match belongs to an earlier run."), { code: "OLD_RUN" });
  const rendered = pattern === undefined ? undefined : renderFor(ctx, { pattern, parts, action, to: input?.to, place: match.event.place, facts: match.event.data.facts });
  return ctx.tx(() => proposeInside(ctx, { action, input, by, match, rendered, callerLevel: level, position: position ?? `${String(action).slice(0, 40)}:${String(input?.to?.role).slice(0, 30)}:${String(input?.to?.place).slice(0, 80)}`, list: match.event.data.unsure ? "if_unsure" : "actions" }));
}

/** The finished message of a sentence pattern, in the recipient's language: { text, language, native_read, pattern }. Throws when a fact is missing. */
export function renderFor(ctx, { pattern, parts, action, to, place, facts }) {
  const known = ctx.actions.get(action)?.reaches && recipient(ctx, to);
  return { ...ctx.render({ pattern, parts, place, facts: to ? factsFor(to.place ?? EVERYWHERE, facts) : facts, language: known?.language }), pattern };
}

/** The first of a rule's sentences whose facts are known. */
function firstOf(ctx, ids, x) {
  for (const [i, pattern] of ids.entries()) try { return renderFor(ctx, { ...x, pattern }); } catch (e) { if (i === ids.length - 1) throw e; }
}

/** The stored answer of the agent that handled the match. The gate looks it up itself, so that nothing depends on what an agent hands over. */
export const answerOf = (ctx, m) => (m.data.agent ? ctx.core.read({ type: "agent.answered", chain: m.chain, run: m.run, limit: 5000 }).find((e) => e.source === "agents" && e.data.purpose === "handle" && e.data.for === m.data.event && e.data.rule === m.data.rule && e.data.agent === m.data.agent) : undefined);
export const isUntrusted = (e) => e.trust === "untrusted" || e.based_on_untrusted || freeText(e) !== null;

/** Inside a transaction. `rendered`: the text came from a sentence pattern; without it an agent's text is its own. `list` says which of the rule's lists holds: actions, if_unsure or if_no. `again_of`: asked for again after it didn't arrive. */
export function proposeInside(ctx, { action, input, by, match, callerLevel, position, list, again_of, facts_used, facts: given_facts, rendered: ready, early, unclear }) {
  const m = match.event, rule = ctx.rules.get(m.data.rule), id = again_of ? `${again_of}~again` : `act_${sha256([m.id, rule?.id, by?.id, list, position].join("|")).slice(0, 24)}`;
  const had = ctx.ledger.action(id);
  if (had) return result(had);
  // An answer may rest on more than the match: the coordinator joins several stories. All of them, and the untrusted mark, come along.
  const because = [m, answerOf(ctx, m)].filter(Boolean);
  const performer = rule && performerOf(ctx, rule, m, by), def = ctx.actions.get(action), place = m.place;
  const wanted = def?.reaches ? recipient(ctx, input?.to) : null;
  const entry = rule && entriesOf(rule, list).find((a) => a.do === action && (!def?.reaches || same(readerOf(ctx, rule, m, targetOf(ctx, a, performer, place), list), wanted)));
  const facts = given_facts ?? m.data.facts;
  const rendered = ready ?? (performer?.kind === "rule" && entry?.pattern ? firstOf(ctx, patternsFor(ctx, rule, entry, m), { action, to: input?.to, place, facts }) : undefined);
  const ownText = entry && textOf(rule, entry, list);
  const own = { ...def?.defaults, ...entry?.with }, given = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  // Only recipient, place and text can come from outside. Everything else, such as an amount, is set by the rule.
  const strange = Object.keys(given).filter((k) => !["to", "place", "text"].includes(k) && given[k] !== own[k]);
  const ours = performer?.kind === "rule" || list !== "actions";
  const full = { ...(given.to !== undefined && { to: given.to }), ...own, place: given.place ?? place, text: rendered ? rendered.text : ours ? (ownText ? fill(ownText, { place, at: m.data.event_at, facts: wanted ? factsFor(wanted.place ?? EVERYWHERE, facts) : facts, timeZone: ctx.timeZone }) : undefined) : given.text };
  // Of an urgent message: a clear sign, not clear, or not checked for it. They are counted apart, so that no message claims more than is known, and an unclear one never takes the place of a clear one.
  const kind = rule && rule.urgent && wanted ? (rule.words && list === "if_unsure" ? "not_checked" : unclear ? "unclear" : "health") : undefined;
  const unchecked = saysUnchecked(ctx, rule, m, def, wanted, performer) && typeof full.text === "string";
  if (unchecked) { const { text } = ctx.render({ pattern: NOT_CHECKED, place, facts, language: rendered?.language ?? "en" }); if (!full.text.includes(text)) full.text = `${full.text} ${text}`; }
  // A request about the same report waits for the same person: then this message says so, never what it is for (59).
  const waits = kind && action === "message.staff" && typeof full.text === "string" && !again_of ? waitingFor(ctx, m.data.report, wanted) : undefined;
  const open = unconfirmed(ctx, because), say = (pattern) => { const r = withSentence(ctx, { text: full.text, native_read }, pattern, rendered?.language ?? "en"); full.text = r.text; native_read = r.native_read; };
  let native_read = rendered?.native_read ?? true;
  if (waits) say("request-also-waits");
  if (open && def?.reaches && typeof full.text === "string") say("not-confirmed");
  // One boss up, because the boss wrote it (57). Only with a fixed sentence: then nothing that somebody wrote travels with it.
  const upward = Boolean(entry && wanted && rendered && !same(targetOf(ctx, entry, performer, place), wanted));
  const d = decide(ctx, { upward, action, input: full, to: wanted, performer, entry, place, campaign: m.campaign, untrusted: because.some(isUntrusted), callerLevel, facts, facts_used, strange, ownText: list !== "actions" || Boolean(rendered), freeText: performer?.kind === "agent" && list === "actions" && !rendered });
  const data = contents(ctx, { id, action, def, to: wanted, input: d.levels.some((l) => l.why.startsWith("The request doesn't")) ? {} : full, place, performer, by, rule, facts, rendered: { language: rendered?.language, native_read }, unconfirmed: open });
  return record(ctx, { id, def, d, data, performer, rule, causes: because.map((e) => e.id), match: m, kind, extra: { list, ...(early && { message_follows: true }), ...(kind && { urgent: kind }), position: String(position).slice(0, 160), again_of, facts_used, ...(unchecked && { unchecked }), ...(waits && { says_request: waits.id }), ...(rendered && { pattern: rendered.pattern }) } });
}

/** Writes action.proposed and its outcome. */
export function record(ctx, { id, def, d, data, performer, rule, causes, match, kind, extra = {}, unlimited = false, actor: person }) {
  const actor = person ?? { kind: performer?.kind ?? "rule", id: performer?.id ?? "unknown", ...(performer && { role: performer.role }) };
  const own = Boolean(match && data.action === "message.staff" && !extra.again_of && wrote(ctx.core.get(match.data.event), data.to)); // set on the proposal too, so that nobody takes it for a new sign
  if (own) extra = { ...extra, own_answer: true };
  const place = data.place, proposed = ctx.emit("action.proposed", { causes, key: `proposed:${id}`, place, actor, data: { ...data, ...extra } });
  const say = { ...data, level: d.level, decided_by: d.decided_by, reason: d.why, levels: d.levels }, cause = [proposed.id];
  if (!unlimited && ["ask", "act"].includes(d.level)) {
    if (own) { ctx.emit("action.logged_only", { causes: cause, key: `outcome:${id}`, place, data: { ...say, level: "log", decided_by: "rule", own_answer: true, reason: "This person wrote it, so nobody needs to tell them." } }); return result(ctx.ledger.action(id)); }
    const first = !extra.again_of && !extra.for_request && data.action === "message.staff" && toldOfHealth(ctx, match?.data.report, data.to, id);
    if (first) { ctx.emit("action.logged_only", { causes: cause, key: `outcome:${id}`, place, data: { ...say, level: "log", decided_by: "rule", told_by: first.id, reason: "This person already got a message about the same report, because it may be about somebody's health." } }); return result(ctx.ledger.action(id)); }
    const hit = reached(ctx, { performer, rule, place, chains: proposed.chains, to: d.level === "act" ? data.to : null, own: id, match: match?.id, kind, byPerson: Boolean(extra.again_of) });
    // A person is told at once, and can try again. Nothing of it waits for the collected message.
    if (hit && person) { ctx.emit("action.refused", { causes: cause, key: `outcome:${id}`, place, data: { ...say, level: "never", decided_by: "limit", reason: limitText(hit) } }); return result(ctx.ledger.action(id)); }
    if (hit) return hold(ctx, { id, hit, say, cause, place, performer, to: data.to });
  }
  if (d.level === "act") { startInside(ctx, id, say, cause); return result(ctx.ledger.action(id)); }
  const boss = performer?.reports_to && ctx.directory.find(performer.reports_to.role, performer.reports_to.place);
  const asked = d.level === "ask" && { expires_at: expiry(ctx, def), waits_for: who(boss) };
  if (asked && !boss) Object.assign(say, { level: "never", decided_by: "access", reason: NOBODY });
  const type = OUTCOME[say.level];
  ctx.emit(type, { causes: cause, key: `outcome:${id}`, place, data: { ...say, ...(type === "action.asked" && { ...asked, contents_hash: hashOf(data, asked.expires_at) }), ...(type === "action.alerted" && { told: who(boss) }) } });
  return result(ctx.ledger.action(id));
}

/** Did this very person write it? Role and place come from the sign-in, never from the text. */
export const wrote = (e, to) => Boolean(e && to && isWritten(e) && e.actor.role === to.role && (e.place === to.place || e.place?.startsWith(`${to.place}/`)));
/** Who gets a message (CONTRACT.md, 57): if the person who would be told about somebody's health wrote it, the next boss up. Not when it is only unchecked: that stands on the page. */
export function readerOf(ctx, rule, m, to, list) {
  if (!rule.urgent || (rule.words && list === "if_unsure") || !wrote(ctx.core.get(m.data.event), to)) return to;
  return ctx.directory.up(to) ?? to;
}
/** One report about somebody's health, one message to a person: the first one about its health, if it is out or waits. */
const toldOfHealth = (ctx, report, to, own) => (report && to ? ctx.ledger.reports().get(report)?.matches.flatMap((m) => m.actions).map((x) => ctx.ledger.action(x))
  .find((a) => a.id !== own && ["health", "unclear"].includes(a.proposed.data.urgent) && a.proposed.data.to?.id === to.id && (a.started ? a.state !== "failed" : a.state === "waiting")) : undefined);

/** What a limit holds back is kept, with the event of the limit. The collected message lists it once the hour is over. */
function hold(ctx, { id, hit, say, cause, place, performer, to }) {
  const hour = hourOf(ctx.core.now().at), urgent = URGENT.has(hit.limit), tell = urgent || hit.limit === "person" ? to : ctx.directory.find(performer.reports_to.role, performer.reports_to.place);
  const limit = ctx.emit("limit.reached", { causes: cause, key: `limit:${hit.limit}:${hit.scope}:${hour}`, place, data: { limit: hit.limit, scope: hit.scope, hour, reason: hit.reason ?? REASONS[hit.limit], tell, by: performerData(performer), rule: say.rule } });
  ctx.emit("action.logged_only", { causes: cause, key: `outcome:${id}`, place, data: { ...say, level: "log", decided_by: "limit", limit_event: limit.id, ...(urgent ? { held_as: hit.limit, reason: `${REASONS[hit.limit]} The report stands on the page.` } : { reason: `${hit.reason ?? REASONS[hit.limit]} It is listed in the collected message.` }) } });
  if (urgent) tellFlood(ctx, hit.limit, to);
  return result(ctx.ledger.action(id));
}

export function contents(ctx, { id, action, def, to, input, place, performer, by, rule, facts = [], rendered, unconfirmed: open }) {
  const connector = !def ? null : def.connector === "recipient" ? to?.channel ?? null : def.connector;
  const fields = Object.entries(input).filter(([k]) => !["to", "place", "text"].includes(k)).map(([k, value]) => ({ key: k, label: LABELS[k]?.[0] ?? k, value, ...(LABELS[k] && { unit: LABELS[k][1] }) }));
  return { action_id: id, action: def ? action : "unknown", label: def?.label ?? "Unknown action", ...(performer?.proposed_by ? { proposed_by: performer.proposed_by } : { agent_name: performer?.name ?? "Unknown" }), by: { kind: performer?.kind ?? "rule", id: performer?.id ?? "unknown" },
    rule: rule?.id ?? null, to: to && { ...who(to), id: to.id, holder: to.holder }, place, text: input.text ?? "", lang: rendered?.language ?? "en", native_read: rendered?.native_read ?? true, fields, connector,
    stand_in_connector: connector === "none" || (ctx.connectors[connector]?.stand_in ?? false), audience: def?.audience, reversible: def?.reversible, facts, ...(rule && aboutHealth(rule) && { health: true }), ...(open && { unconfirmed: true }) };
}
/** Is email, and email that really leaves, the only way to this recipient? Then a text a person typed can't reach them (readable.mjs). */
export const onlyByEmail = (ctx, def, to) => (def.connector === "recipient" ? to.channel : def.connector) === "email" && ctx.connectors.email?.stand_in !== true;
export const performerData = ({ kind, id, name, role, place, reports_to }) => ({ kind, id, agent_name: name, role, place, reports_to });

/** Whose rights count: the agent that handles the match, or the rule in the name of `as`. Anybody else gets null, so nothing happens. */
export function performerOf(ctx, rule, m, by) {
  if (by?.kind === "agent") { const a = ctx.agents.find((x) => x.id === by.id); return a && m.data.agent === a.id ? { kind: "agent", id: a.id, name: a.name, role: a.role, place: a.place, reports_to: a.reports_to, may: a.may } : null; }
  if (by?.kind !== "rule" || by.id !== rule.id) return null;
  const agent = ctx.agents.find((x) => x.id === m.data.agent);
  // Without `as`, a rule's own message goes out in the agent's name; without an agent there, in the name of the district.
  const as = rule.as ?? (agent ? { role: agent.role, place: agent.place } : { role: "district", place: "event.district" });
  const place = as.place.startsWith("event.") ? ctx.placeOf(as.place, m.place) : as.place;
  return place ? { kind: "rule", id: rule.id, name: rule.title, role: as.role, place, reports_to: agent && !rule.as ? agent.reports_to : { role: as.role, place } } : null;
}
const recipient = (ctx, to) => (to ? ctx.directory.find(to.role, to.place) : null);
const same = (a, b) => Boolean(a && b && a.id === b.id);
/** Who an entry of a rule means: the boss, or the holder of a role for the event's place. */
export function targetOf(ctx, entry, performer, place) {
  if (entry.to?.startsWith("role.")) return ctx.directory.find(entry.to.slice(5), place);
  return performer ? ctx.directory.find(performer.reports_to.role, performer.reports_to.place) : null;
}
/** The rule's own text for an entry. A message for the unsure case always has one. */
export const textOf = (rule, entry, list) => entry.text ?? rule.text ?? (list === "if_unsure" ? `${rule.title.replace(/[{}.]/g, "")}: {place}, {date}. I couldn't check it. Please look at it.` : undefined);

/** -> { level, decided_by, event }: the same for the same action, however often it is asked. */
export function result(a) {
  const first = a.asked ?? a.started ?? a.end;
  return { level: first.data.level, decided_by: first.data.decided_by, event: first };
}
