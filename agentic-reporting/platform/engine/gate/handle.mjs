// From an event to proposals: which rules fit, are they due, who handles them. A match is stored before anybody is asked.
import { COMPARE, appliesTo, entriesOf, factsNeeded, isReport, isWritten, patternFacts, whyOf } from "./rules.mjs";
import { MAX, REASONS, hourOf } from "./limits.mjs";
import { answerOf, keptBack, performerOf, proposeInside, readerOf, renderFor, targetOf, wrote } from "./propose.mjs";
import { hasWord } from "./words.mjs";
import { freeText } from "../core/event.mjs";
import { byTrouble } from "./ledger.mjs";

const AGENT_LIMIT_MS = 45_000; // the agents have 20 seconds of their own; this only catches one that hangs

/** The subscriber. It stores what follows from the event and returns; agents work afterwards. */
export function onEvent(ctx, event) {
  if (event.data.by_hand && event.source === "gate") return; // a follow-up that a person set has its own reminder (byhand.mjs)
  const rules = ctx.rules.list.filter((r) => appliesTo(r, event));
  if (!rules.length || event.data.catch_up || event.run !== ctx.core.now().run) return;
  for (const rule of rules) ctx.tx(() => (rule.when.each ? eachPlace(ctx, rule, event) : evaluate(ctx, rule, event, event.place)));
}

function eachPlace(ctx, rule, event) {
  if (stopped(ctx, event)) return;
  for (const place of ctx.directory.places(rule.when.each)) evaluate(ctx, rule, event, place, { quiet: true });
}
/** Stopped by a person now, or when the event was recorded: then it never starts anything, not even later. Trouble with the log is something else: that is made up for. */
function stopped(ctx, event) {
  if (ctx.ledger.mode().decided === "stopped") return true;
  const last = ctx.core.read({ type: "engine.mode_changed", before: event.seq, latest: true, limit: 500 }).find((e) => !byTrouble(e));
  return (last?.data.mode ?? "stopped") === "stopped";
}

/** Do the rule's exact checks hold? { verdict: yes | no | unknown | skip, facts }. Missing or too old is never yes. skip: a check with `otherwise: skip` doesn't hold, so the rule isn't about this event at all. */
export function verdict(ctx, rule, { place, event, extra = [] }) {
  const of = (name, at) => ctx.facts.fact(name, { place: at, chain: event.chain, item: event.data.item ?? null, kept_at: place ?? at });
  const facts = new Map(); let result = "yes", skip = false;
  for (const c of rule.check ?? []) {
    const f = of(c.fact, c.for === "event.chain" ? place : ctx.placeOf(c.for, place)); facts.set(c.fact, f);
    const holds = f.value === null || typeof f.value !== typeof c.value ? null : COMPARE[c.is](f.value, c.value);
    if (holds === false && c.otherwise === "skip") skip = true;
    if (holds === false) result = "no"; else if (holds === null && result === "yes") result = "unknown";
  }
  for (const n of [...factsNeeded(rule), ...extra]) if (!facts.has(n)) facts.set(n, of(n, place));
  if (result === "yes" && patternFacts(rule).some((n) => facts.get(n).value === null)) result = "unknown";
  return { verdict: skip ? "skip" : result, facts: [...facts.values()] };
}

/** One rule, one event, one place. Inside a transaction. `afresh`: checked once more after an earlier match came to nothing. */
export function evaluate(ctx, rule, event, place, { quiet = false, afresh = null } = {}) {
  const id = `${rule.id}:${event.id}:${place ?? "-"}${afresh ? `:${afresh}` : ""}`, report = isReport(event) || rule.when.type === "*";
  const had = ctx.ledger.matches().find((m) => m.event.key === `match:${id}`);
  if (had) return ctx.toHandle.push(had.event.id);
  const base = { rule: rule.id, title: rule.title, event: event.id, event_type: event.type, event_at: event.at, ...(report && { report: event.id }) };
  const skip = (reason, data, causes = [event.id]) => (quiet ? null : ctx.emit("rule.skipped", { causes, key: `skip:${id}`, place, campaign: event.campaign, actor: { kind: "rule", id: rule.id }, data: { ...base, reason, ...data } }));
  const alert = Boolean(rule.words && hasWord(rule.words, event));
  if (rule.words && !alert && !(report && rule.judge && freeText(event) !== null)) return null; // nothing somebody wrote
  if (!rule.when.each && stopped(ctx, event)) return skip("The engine was stopped.", { why: "stopped" });

  const from = lineage(ctx, event), agent = handlerOf(ctx, rule, place);
  if (from.rules.has(rule.id)) return skip("This rule already led to this event.", { why: "circle" });
  if (agent && from.agents.has(agent.id)) return skip("The same agent already led to this event.", { why: "circle" });
  if (from.depth >= MAX.depth) return tooDeep(ctx, rule, event, place, agent, skip);

  const v = verdict(ctx, rule, { place, event, extra: agent?.facts });
  const noAgent = rule.handle && rule.handle !== "none" && !agent;
  let unsure = null;
  if (v.verdict === "unknown") unsure = `Not known: ${v.facts.filter((f) => f.value === null).map((f) => `${f.label.toLowerCase()} (${f.reason})`).join(", ")}`;
  else if (v.verdict === "no" && report) unsure = `The figures don't fit the report. ${whyOf(rule, v.facts)}`;
  else if (noAgent) unsure = "No agent looks after this place.";
  if (v.verdict === "skip" || (v.verdict === "no" && !report)) return skip(whyOf(rule, v.facts), { why: "conditions", facts: v.facts });
  if (unsure && !rule.if_unsure) return skip(unsure, { why: "unsure", facts: v.facts });

  const open = earlier(ctx, rule, event, place, Boolean(unsure));
  // The same place isn't yet the same matter: where the rule has a judge, only its yes makes a report a repeat.
  if (open && !(report && rule.judge)) return again(ctx, open, event, report, skip);
  const m = ctx.emit("rule.matched", { causes: [event.id], key: `match:${id}`, place, campaign: event.campaign, actor: { kind: "rule", id: rule.id }, data: { ...base, unsure: Boolean(unsure), reason: unsure ?? whyOf(rule, v.facts), ...(alert && { alert, [rule.words]: true }), ...(open && { maybe_repeat_of: open.event.id }), ...(ctx.core.example?.(place, ctx.core.now().at) && { demo_example: true }), agent: agent?.id ?? null, facts: v.facts } });
  return ctx.toHandle.push(m.id);
}

/** What follows from a match and needs a yes: asked for, or held back by a limit or the mode before anybody was asked. */
const requestsOf = (actions, m) => m.actions.map((id) => actions.get(id)).filter((a) => a.asked || a.end?.data.levels?.some((l) => l.level === "ask"));
/** Somebody said yes, and a limit didn't let it through: that settles nothing, so the next report gets its own turn. */
const stuck = (actions, m) => requestsOf(actions, m).some((a) => a.state === "refused" && a.end.data.decided_by === "limit" && a.end.data.yes);
const waitingOf = (actions, m) => requestsOf(actions, m).find((a) => a.state === "waiting");
/** The last request somebody said yes or no to. One that ran out, or was never asked, had no answer. */
const answeredOf = (actions, m) => requestsOf(actions, m).filter((a) => a.asked && (a.approved || a.state === "rejected" || a.end?.data.yes)).at(-1);
/** The match that `once_per` counts. A sure match also covers an unsure one, not the other way round. While its request waits for an answer, it counts however old it is. */
function earlier(ctx, rule, event, place, unsure) {
  if (!rule.once_per) return null;
  const item = event.data.item, other = (m) => item && isReport(event) && ![undefined, null, item].includes(ctx.core.get(m.data.event).data.item);
  const closed = (m) => isReport(event) && ctx.ledger.followUps().some((f) => f.closed && !f.hand && f.chains.includes(m.chain)) && !ctx.ledger.openFollowUps(m.chain).some((f) => !f.hand); // that shortage is over
  const actions = ctx.ledger.actionsById(), waits = (m) => Boolean(waitingOf(actions, m)), age = (e) => Date.parse(event.at) - Date.parse(e), short = rule.once_per.after_answer_minutes;
  const recent = (m) => { const over = short && requestsOf(actions, m).map((a) => a.approved ?? a.end).at(-1); return over ? age(over.at) < short * 60_000 : Math.abs(age(m.event.data.event_at)) < rule.once_per.hours * 3600_000; };
  const all = ctx.ledger.matches().filter(({ event: m, unsure: was }) => m.data.rule === rule.id && m.run === event.run && !m.data.maybe_repeat_of && !other(m) && !closed(m) && (!rule.once_per.place || m.place === place) && (unsure || !was)).filter((m) => !stuck(actions, m));
  return all.filter(waits).at(-1) ?? all.filter(recent).at(-1) ?? null;
}
function again(ctx, open, event, report, skip, more) {
  if (!report) return skip("Already handled a short time ago.", { why: "once" });
  const n = open.again.length + 1, actions = ctx.ledger.actionsById(), waiting = waitingOf(actions, open), request = waiting ?? answeredOf(actions, open);
  return skip(`${waiting ? `A request for ${open.event.place?.split("/").at(-1)} is already waiting. ` : ""}Reported again, ${n} ${n === 1 ? "time" : "times"}.`, { why: "again", again: n, ...(request && { joined: { chain: open.event.chain, request: request.id, waiting: Boolean(waiting) } }), ...more }, [open.event.id, event.id]);
}
function tooDeep(ctx, rule, event, place, agent, skip) {
  const by = performerOf(ctx, rule, { place, data: { agent: agent?.id } }, agent ? { kind: "agent", id: agent.id } : { kind: "rule", id: rule.id });
  if (by) ctx.emit("limit.reached", { causes: [event.id], key: `limit:depth:${rule.id}:${event.id}:${place}`, place, data: { limit: "depth", scope: event.chain, hour: hourOf(ctx.core.now().at), reason: REASONS.depth, rule: rule.id, tell: ctx.directory.find(by.reports_to.role, by.reports_to.place), by: { kind: by.kind, id: by.id, agent_name: by.name, role: by.role, place: by.place, reports_to: by.reports_to } } });
  return skip(REASONS.depth, { why: "limit" });
}
export function handlerOf(ctx, rule, place) {
  if (!rule.handle || rule.handle === "none") return null;
  const near = (a) => place && (place === a.place || place.startsWith(`${a.place}/`));
  return ctx.agents.find((a) => (a.id === rule.handle || a.kind === rule.handle) && near(a)) ?? null;
}

/** What led to an event: how many rules in a row, and which rules and agents since a person last said something. */
export function lineage(ctx, event, seen = new Map()) {
  if (seen.has(event.id)) return seen.get(event.id);
  const out = { depth: 0, rules: new Set(), agents: new Set() }; seen.set(event.id, out);
  for (const id of event.causes) {
    const cause = ctx.core.get(id); if (!cause) continue;
    const up = lineage(ctx, cause, seen);
    out.depth = Math.max(out.depth, up.depth);
    if (!isWritten(event)) { up.rules.forEach((r) => out.rules.add(r)); up.agents.forEach((a) => out.agents.add(a)); }
  }
  if (event.type === "rule.matched") { out.depth++; out.rules.add(event.data.rule); if (event.data.agent) out.agents.add(event.data.agent); }
  if (event.actor.kind === "agent") out.agents.add(event.actor.id);
  return out;
}

/** What follows a match. It may run again after a restart: agents give their stored answer, and proposals have fixed ids. */
export async function handleMatch(ctx, id) {
  const match = ctx.ledger.match(id); if (!match || match.handled || match.event.run !== ctx.core.now().run) return;
  const m = match.event, rule = ctx.rules.get(m.data.rule), event = ctx.core.get(m.data.event);
  const skip = (reason, data, key = "handled") => ctx.tx(() => ctx.emit("rule.skipped", { causes: [m.id], key: `${key}:${m.id}`, place: m.place, data: { rule: m.data.rule, title: m.data.title, reason, ...(m.data.report && { report: m.data.report }), ...data } }));
  if (!rule) return skip("The rule no longer exists.", { why: "rule" });
  // Trouble with the log is no decision: the match stays open, and tick() takes it up again once the log works.
  const halt = () => { if (ctx.trouble()) throw new Error("it waits until the log works again"); return ctx.mode() === "stopped" && (skip("The engine was stopped.", { why: "stopped" }), true); };
  const begun = Date.now();
  /** One report, one message to a person (50): while the health question about it is open, the ordinary message waits for the answer. Whatever else follows doesn't:
   *  a request is there at once, and the message about somebody's health can mention it (59). An urgent rule waits half a second at most, only to learn that the model is off. */
  const put = async (work, tells) => {
    if (m.data.report && !rule.words && tells) {
      await Promise.resolve(); // the other rules get to see the event first
      if (!healthKnown(ctx, m.data.report)) {
        if (halt()) return;
        if (!rule.urgent) ctx.tx(() => work(true));
        const until = rule.urgent ? begun + 500 : Date.now() + Math.max(leftFor(ctx, event), 0) + HEALTH_GRACE_MS;
        while (!healthKnown(ctx, m.data.report) && Date.now() < until) await new Promise((r) => setTimeout(r, 25));
      }
    }
    if (!halt()) ctx.tx(() => work(false));
  };
  const instead = (list) => put((early) => { proposeList(ctx, match, rule, list, undefined, early); if (list === "if_unsure" && judged) proposeAlways(ctx, match, rule, early); if (!early) recheck(ctx, rule, id); }, entriesOf(rule, list).some((e) => e.do === MESSAGE)), unsure = () => instead("if_unsure");
  let judged = false; // the judge said yes: it is what the rule is about, whatever the agent does with it
  if (halt()) return;
  const repeat = m.data.maybe_repeat_of && ctx.ledger.match(m.data.maybe_repeat_of);
  if (m.data.unsure && !repeat) return unsure();
  const facts = Object.fromEntries(m.data.facts.map((f) => [f.fact, f])), at = { ...event, place: m.place };
  if (rule.judge && !m.data.alert) {
    const answer = rule.words ? await askFirst(ctx, rule, at, facts) : await inTime(ctx, "judge", (signal) => ctx.askJudge(rule.judge.question, at, facts, { rule, agent: m.data.agent, cause: m.id, signal })) ?? "failed";
    if (halt()) return;
    const said = rule.words && answer === "failed" && keptBack(ctx, m, rule.id) === "health" ? "yes" : answer; // a clear sign needs no model (66)
    // A person's report never vanishes: the boss sees a "no" on the page, so that a wrong one is noticed.
    if (said === "no" && rule.words) return skip(`Judged "no": ${rule.judge.question}`, { why: "judged" }); // other rules look at the same message; unseen() watches that somebody hears of it
    const off = said === "failed" && withoutModel(ctx, m, rule.id, event.id);
    // Written by the very person who would be told: it stands on the page of the next boss up, who also gets a message, once in each story.
    if (rule.words && said !== "yes" && !off && tellsWriter(ctx, rule, m, event)) return ctx.soon(() => { if (!QUIET.has(event.type)) tellNextUp(ctx, match, rule, event); return skip("Not clear whether it is about a child's health.", { why: "unclear" }); });
    // An answer, or what a person typed for a proposal, when it isn't clear: nobody gets a message, it stands on the page and in the story (CONTRACT.md, 57 and 62). A clear sign never comes here.
    const unclear = () => ctx.soon(() => (QUIET.has(event.type) ? skip("Not clear whether it is about a child's health.", { why: "unclear" }) : proposeList(ctx, match, rule, "actions", undefined, false, true)));
    if (rule.words && said === "unsure") return unclear();
    if (rule.words && said === "failed") return off ? skip("Nobody has checked this message for illness.", { why: "unchecked" }, "unchecked") : unclear();
    if (said === "no") return m.data.report ? instead("if_no") : skip(`Judged "no": ${rule.judge.question}`, { why: "judged" });
    if (said !== "yes") return rule.if_unsure ? unsure() : skip("The question couldn't be answered.", { why: "unsure" });
    if (repeat) return ctx.tx(() => joinRepeat(ctx, rule, event, m, repeat));
  }
  judged = Boolean(rule.judge);
  if (!m.data.agent) return put((early) => proposeList(ctx, match, rule, "actions", undefined, early), entriesOf(rule, "actions").some((e) => e.do === MESSAGE));
  const answer = await inTime(ctx, "agent", (signal) => ctx.askAgent(at, rule, facts, { agent: m.data.agent, cause: m.id, signal }), rule.urgent ? leftFor(ctx, event) : undefined) ?? { failed: "error", proposals: [] };
  if (halt()) return;
  if (answer.failed && rule.if_unsure) return unsure();
  if (!answer.proposals?.length) return answer.left_to ? skip("Left to the coordinator, who joins the findings.", { why: "left", left_to: answer.left_to }) : m.data.report ? unsure() : skip("The agent proposes nothing.", { why: "nothing" });
  return put((early) => { proposeAnswer(ctx, match, rule, answer, early); proposeAlways(ctx, match, rule, early); }, answer.proposals.some((p) => p.action === MESSAGE));
}
/** The judge said yes to a report that came while a story on the same matter was open: it joins that story. */
function joinRepeat(ctx, rule, event, m, open) {
  const base = { rule: rule.id, title: rule.title, event: event.id, event_type: event.type, event_at: event.at, report: event.id };
  again(ctx, open, event, true, (reason, data, causes) => ctx.emit("rule.skipped", { causes, key: `handled:${m.id}`, place: m.place, campaign: event.campaign, actor: { kind: "rule", id: rule.id }, data: { ...base, reason, ...data } }), { match: m.id });
  // The open story came to nothing meanwhile: then this clear report gets its own turn.
  if (open.unsure && !open.event.data.unsure) evaluate(ctx, rule, event, m.place, { afresh: "again" });
}
const healthKnown = (ctx, report) => { const r = ctx.ledger.reports().get(report); return !r || r.unchecked || r.matches.every((x) => x.handled || !ctx.rules.get(x.event.data.rule)?.words); };
/** `left`: less time than usual. With none left the call is cancelled before it starts; an answer that is stored already still counts. */
async function inTime(ctx, what, work, left = Infinity) {
  const cancel = new AbortController(), limit = Math.min(ctx.agentLimitMs ?? AGENT_LIMIT_MS, left); let timer;
  if (limit <= 0) cancel.abort();
  const late = new Promise((_, no) => { timer = setTimeout(() => { cancel.abort(); no(new Error("no answer in time")); }, Math.max(limit, 200)); });
  try { return await Promise.race([work(cancel.signal), late]); } catch (e) { ctx.say(`${what}: ${e.message}`); return null; } finally { clearTimeout(timer); }
}
/** Whoever writes about a child's health waits at most this long for a model, counted from when the report was stored (CONTRACT.md, 55). A restart doesn't begin it again. */
const MESSAGE = "message.staff", HEALTH_GRACE_MS = 3_000; // time to store what follows from the answer or from giving up
const HEALTH_LIMIT_MS = 7_000; // so that what follows from giving up is out within 10 s
const leftFor = (ctx, event) => Date.parse(event.recorded_at) + HEALTH_LIMIT_MS - ctx.realNow();
/** The health question about a report, asked once however many ask for it: the fast lane first, the normal line later. */
function askFirst(ctx, rule, event, facts = {}) {
  const key = `${rule.id}:${event.id}`;
  if (!ctx.asked.has(key)) ctx.asked.set(key, inTime(ctx, "judge", (signal) => ctx.askJudge(rule.judge.question, event, facts, { rule, cause: event.id, signal }), leftFor(ctx, event)).then((said) => said ?? "failed"));
  return ctx.asked.get(key);
}
/** Texts that send no message when it isn't clear whether they are about somebody's health. */
const QUIET = new Set(["proposal.made", "reply.received"]);
/** Would the message go to whoever wrote the report? */
function tellsWriter(ctx, rule, m, event) {
  const performer = performerOf(ctx, rule, m, { kind: "rule", id: rule.id });
  return rule.actions.some((a) => ctx.actions.get(a.do).reaches && wrote(event, targetOf(ctx, a, performer, m.place)));
}
/** The fast lane (CONTRACT.md, 53): a report goes through the rules about somebody's health on arrival, ahead of all other work.
 *  Nothing is written unless there is something to tell. The normal line meets the same event later; the ids are the same, so nothing happens twice. */
export function onFirst(ctx, event) {
  if (!isWritten(event) || event.data.catch_up || event.run !== ctx.core.now().run || ctx.mode() === "stopped") return;
  const had = (rule) => ctx.ledger.reports().get(event.id)?.matches.some((m) => m.event.data.rule === rule.id);
  const go = (rule) => ctx.tx(() => evaluate(ctx, rule, event, event.place));
  for (const rule of ctx.rules.list.filter((r) => r.urgent && appliesTo(r, event) && !r.when.each && !had(r))) {
    if (!rule.words || hasWord(rule.words, event)) go(rule);
    else if (rule.judge && !rule.check && event.place && freeText(event) !== null)
      ctx.track(askFirst(ctx, rule, event).then((said) => { if (said !== "no" && !(said === "failed" && withoutModel(ctx, event, rule.id, event.id)) && !had(rule)) return ctx.soon(() => had(rule) || evaluate(ctx, rule, event, event.place)); }).catch((e) => ctx.problem(`The fast lane failed for ${event.id}: ${e.message}`)));
  }
}
/** Reports that had joined a match which then turned out unsure get their own turn: one unclear message must not silence a clear one. */
function recheck(ctx, rule, id) {
  const match = ctx.ledger.match(id); if (match.event.data.unsure) return;
  for (const e of match.again) evaluate(ctx, rule, ctx.core.get(e.data.report), e.place, { afresh: "again" });
}

/** An agent's proposals, all in one step. If none of them reaches anybody and a person had reported it, the boss hears of it. */
function proposeAnswer(ctx, match, rule, { proposals, facts_used }, early = false) {
  const by = { kind: "agent", id: match.event.data.agent };
  // The coordinator works with the facts of others. They stand in its stored answer, put there by code and not by the model.
  const own = match.event.data.facts;
  const stored = answerOf(ctx, match.event)?.data.facts ?? [];
  const facts = [...own, ...stored.filter((f) => !own.some((o) => o.fact === f.fact)).map((f) => ({ ...f, label: ctx.facts.label(f.fact) }))];
  const toOf = (p) => {
    if (!ctx.actions.get(p.action)?.reaches) return undefined;
    const to = readerOf(ctx, rule, match.event, ctx.directory.find(p.role, p.place), "actions");
    return { role: to?.role ?? p.role, place: to?.place ?? p.place };
  };
  let rendered;
  try { rendered = proposals.map((p) => (p.pattern === undefined ? undefined : renderFor(ctx, { ...p, to: toOf(p), place: match.event.place, facts }))); }
  catch (e) { // a sentence that lacks a fact is never sent half finished
    if (early) return;
    ctx.say(`pattern: ${e.message}`);
    if (rule.if_unsure) { proposeList(ctx, match, rule, "if_unsure"); return recheck(ctx, rule, match.event.id); }
    return ctx.emit("rule.skipped", { causes: [match.event.id], key: `handled:${match.event.id}`, place: match.event.place, data: { rule: rule.id, title: rule.title, reason: "The agent's sentence needs a fact that isn't known.", why: "unsure" } });
  }
  const out = proposals.map((p, i) => {
    if (early && p.action === MESSAGE) return null;
    const to = toOf(p);
    return proposeInside(ctx, { rendered: rendered[i], action: p.action, input: { ...(to && { to }), text: p.text }, by, match, position: String(i), list: "actions", facts_used, facts, early });
  });
  if (!early && match.event.data.report && out.every((r) => r.level === "never") && ctx.mode() !== "stopped") { proposeList(ctx, match, rule, "if_unsure"); recheck(ctx, rule, match.event.id); }
}
/** What must happen whatever the agent answered: the entries marked `always` that nothing has asked for or done yet. */
function proposeAlways(ctx, match, rule, early = false) {
  const had = () => ctx.ledger.match(match.event.id).actions.map((id) => ctx.ledger.action(id)).filter((a) => a.state !== "refused");
  proposeList(ctx, match, rule, "actions", (e) => e.always && !had().some((a) => a.proposed.data.action === e.do), early);
}
/** Why the judge gave no answer: no model at all, or only an unusable answer to this one question? */
const NO_MODEL = new Set(["off", "stopped", "budget", "key", "busy", "unavailable"]);
const withoutModel = (ctx, { chain, run }, rule, report) => { const e = ctx.core.read({ type: "agent.failed", chain, run, limit: 5000 }).filter((x) => x.source === "agents" && x.data.for === report && x.data.rule === rule && x.data.purpose === "judge").at(-1); return NO_MODEL.has(e?.data.result); };
/** Reports nobody could check for illness: once the other rules are done with one, either an ordinary message has said so, or a message of its own does. */
export function tellUnchecked(ctx) {
  if (ctx.mode() === "stopped") return;
  for (const r of ctx.ledger.reports().values()) {
    const own = r.unchecked; if (!own || own.handled || own.event.run !== ctx.core.now().run || r.matches.some((m) => m !== own && !m.handled)) continue;
    const said = r.matches.flatMap((m) => m.actions).map((id) => ctx.ledger.action(id)).find((a) => a.proposed.data.unchecked && (a.started || a.state === "waiting")), rule = ctx.rules.get(own.event.data.rule);
    ctx.tx(() => (said || !rule ? ctx.emit("rule.skipped", { causes: [own.event.id], key: `handled:${own.event.id}`, place: own.event.place, data: { rule: own.event.data.rule, title: own.event.data.title, report: r.event.id, why: "said", reason: "The message to the person responsible says that nobody has checked it." } }) : proposeList(ctx, own, rule, "if_unsure")));
  }
}
/** `early`: everything but the message, which follows once the health question is answered. */
function proposeList(ctx, match, rule, list, only = () => true, early = false, unclear = false) {
  const by = { kind: "rule", id: rule.id }, m = match.event, performer = performerOf(ctx, rule, m, by);
  entriesOf(rule, list).forEach((entry, i) => {
    if (!only(entry) || (early && entry.do === MESSAGE)) return;
    const def = ctx.actions.get(entry.do), to = def.reaches ? readerOf(ctx, rule, m, targetOf(ctx, entry, performer, m.place), list) : null;
    proposeInside(ctx, { action: entry.do, input: def.reaches ? { to: to ? { role: to.role, place: to.place } : { role: entry.to?.slice(5) ?? "nobody", place: m.place } } : {}, by, match, position: `${list}:${i}`, list, early, unclear });
  });
}
/** What the boss wrote isn't clear: the next one up is told, unless the story already holds such a message to them that is out or waits (CONTRACT.md, 57). With nobody above, it only stands on the page. */
function tellNextUp(ctx, match, rule, event) {
  const m = match.event, performer = performerOf(ctx, rule, m, { kind: "rule", id: rule.id });
  const told = (to) => ctx.ledger.actions().some((a) => a.run === m.run && a.proposed.chain === m.chain && a.proposed.data.urgent === "unclear" && a.proposed.data.to?.id === to.id && (a.started ? a.state !== "failed" : a.state === "waiting"));
  proposeList(ctx, match, rule, "actions", (entry) => { const to = entry.do === MESSAGE && readerOf(ctx, rule, m, targetOf(ctx, entry, performer, m.place), "actions"); return Boolean(to) && !wrote(event, to) && !told(to); }, false, true);
}
