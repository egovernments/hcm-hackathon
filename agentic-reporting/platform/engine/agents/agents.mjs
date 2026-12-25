// The system agents: handle() and judge() of CONTRACT.md section 9. An agent gets facts and proposes. It has no way to act:
// nothing in this folder knows a connector, a database of the campaign, the web (except the model itself) or a shell.
import { randomUUID } from "node:crypto";
import { freeText } from "../core/api.mjs";
import { checkAnswer, menu, placesFor, titleOf } from "./check.mjs";
import { fallback } from "./fallback.mjs";
import { alreadyJoined, factsOf, findingsAbout } from "./join.mjs";
import { healthByKind, mayGo } from "./keep.mjs";
import { covers } from "./load.mjs";
import { belowFact, factsIn, fitting, render } from "./patterns.mjs";
import { AgentProblem, WORTH_A_RETRY } from "./problem.mjs";
import { PATIENCE } from "./standby.mjs";
import { handlePrompt, judgePrompt, outsideText, wasCut } from "./prompt.mjs";

export const SECONDS = 20;                 // for one handle() or judge(), waiting and a second try included
const TRIES = 2;
/** When a call takes longer than this, a second one starts beside it, if a place is free. About one call in ten is slower. */
const EARLY_MS = { judge: 2500, handle: 5000 };
/** Every rule about a child's health is urgent (CONTRACT.md 12.52). The pages tell it by this mark, not by the rule's name. */
const urgentOf = (rule) => (rule?.urgent === true ? { urgent: true } : {});
const TOO_LATE = 0.15;                    // no new call in the last 15 percent of the time (3 of 20 seconds)
const factList = (facts, names = Object.keys(facts)) => names.filter((k) => Object.hasOwn(facts, k)).map((k) => ({ fact: k, value: facts[k]?.value ?? null, unit: facts[k]?.unit, as_of: facts[k]?.as_of, source: facts[k]?.source, place: facts[k]?.place, stand_in: facts[k]?.stand_in, ...(facts[k]?.below && { below: facts[k].below, reason: facts[k].reason }) }));

/** `check`: only tests of what comes after the barrier pass one of their own (keep.mjs). `standBy` (standby.mjs): steps in for a few known sentences when the real model gives no answer. For all others people get the fixed messages. */
export function makeAgents({ core, agents, think, check, standBy = null, seconds = SECONDS, patience = PATIENCE }) {
  const standIn = !think.provider.paid;

  /** An event about a call. Core adds chain, run and the untrusted mark from the causes. */
  function log(type, { key, causes, place, campaign, who, data }) {
    return core.append({ type, source: "agents", key, stand_in: standIn || data.prepared !== undefined, trust: "trusted", actor: { kind: "agent", id: who.id, role: who.role }, place, campaign, causes, data: { agent: who.id, agent_name: who.name, kind: who.kind, model: think.provider.name, ...data } });
  }

  /** Up to two tries within the time, a third after a broken connection. The second one starts early when the first takes long; both go on, and the first valid answer counts. `accept(json)` gives { value } or { problems }. -> { value, use } or an AgentProblem. */
  async function askModel({ purpose, who, rule, event, causes, input, promptFor, accept, cancel }) {
    const time = new AbortController(), most = standBy?.knows(event) ? Math.min(seconds * 1000, patience[purpose]) : seconds * 1000;
    const timer = setTimeout(() => time.abort(), most);
    const end = performance.now() + most * (1 - TOO_LATE), left = () => (time.signal.aborted ? 0 : end - performance.now());
    const stop = () => time.abort();
    if (cancel?.aborted) stop(); else cancel?.addEventListener("abort", stop, { once: true });
    const base = { causes, place: event.place, campaign: event.campaign, who };
    const about = { purpose, rule: rule?.id ?? null, for: event.id, ...urgentOf(rule) };
    const total = { tokens_in: 0, tokens_out: 0, usd: 0, ms: 0 };
    const add = (use) => { for (const k of Object.keys(total)) total[k] += use[k] ?? 0; };
    return new Promise((resolve, reject) => {
      let n = 0, live = 0, most = TRIES, over = false, problems, early;
      const end = (how, x) => { over = true; clearTimeout(early); cancel?.removeEventListener("abort", stop); how(x); };
      const failed = (call, attempt, e, last) => log("agent.failed", { ...base, key: last ? `result:${event.id}:${rule?.id}:${who.id}:${purpose}` : `failed:${call}`, data: { ...about, call, attempt, result: e.code, ...reasonFor(e), last, ...(last ? total : e.use) } }); // the last event adds up all tries, as an answer does
      /** A try that ends after another one has answered: only its cost still counts. The engine may have ended meanwhile. */
      const unneeded = (call, attempt, use) => { try { log("agent.failed", { ...base, key: `failed:${call}`, data: { ...about, call, attempt, result: "not_needed", reason: "The other try answered first.", last: false, ...use } }); } catch { /* the record of costs has it */ } };
      const soon = (ms) => { clearTimeout(early); if (!over && n < most) early = setTimeout(() => { if (!over && n < most && left() > 0) go(true); }, ms); };
      async function go(spare = false) {
        const call = randomUUID(), attempt = ++n; let called = false; live++;
        try {
          const before = (reserved) => { log("agent.called", { ...base, key: `called:${call}`, data: { ...about, call, attempt, reserved_usd: reserved } }); called = true; soon(EARLY_MS[purpose]); };
          const { json, use } = await think({ purpose, prompt: promptFor(problems), input, signal: time.signal, left, before, urgent: rule?.urgent === true, spare });
          if (over) return unneeded(call, attempt, use);
          const r = accept(json);
          if (r.none) throw new AgentProblem("no_pattern", "No sentence pattern fits.", use);
          if (r.problems) throw new AgentProblem("rejected", r.problems.join("; "), use);
          add(use); end(resolve, { value: r.value, use: total, call, attempt });
        } catch (e) {
          if (over) { if (called) unneeded(call, attempt, e.use ?? {}); return; }
          if (!(e instanceof AgentProblem)) return end(reject, e);
          if (e.code === "no_place") { n--; return soon(500); }        // the first try goes on; look again a little later
          add(e.use); most = e.code === "unavailable" ? TRIES + 1 : most; // a broken connection says nothing about the question, so it may be asked once more
          if (e.code === "budget" && !e.because) tellLimit(event, causes, who);
          const again = n < most && WORTH_A_RETRY.has(e.code) && left() > 0;
          if (again || live > 1) { failed(call, attempt, e, false); problems = e.code === "rejected" || e.code === "nonsense" ? e.message.split("; ") : problems; if (again) go(); return; }
          e.failed = () => failed(call, attempt, e, true);
          e.asked = { use: total, call, attempt };
          end(reject, e);
        } finally { if (--live === 0 && over) clearTimeout(timer); }
      }
      go();
    });
  }
  /** First the barrier: what may be about somebody's health goes to no model and to no prepared answer. Then the model, and when it gives no answer to a known sentence the prepared one. `prepared` (why the model gave none) and `why` (one sentence for the page) go into the stored answer. */
  async function ask(q) {
    try { mayGo(q.event, q.input, core.places?.() ?? [], check, core.read({ chain: q.event.chain, run: core.now().run, limit: 5000 })); }
    catch (e) { e.failed = () => log("agent.failed", { key: `result:${q.event.id}:${q.rule?.id}:${q.who.id}:${q.purpose}`, causes: q.causes, place: q.event.place, campaign: q.event.campaign, who: q.who, data: { purpose: q.purpose, rule: q.rule?.id ?? null, for: q.event.id, ...urgentOf(q.rule), result: e.code, sign: e.sign, reason: e.message, last: true, model: null, tokens_in: 0, tokens_out: 0, usd: 0, ms: 0 } }); throw e; }
    try { const r = await askModel(q); return { ...r, mark: {} }; }
    catch (e) {
      const other = standBy && e instanceof AgentProblem && !q.cancel?.aborted ? await standBy.instead(e.because ?? e.code, q) : null;
      if (!other) throw e;
      return { ...e.asked, value: other.value, mark: { prepared: e.because ?? e.code, why: other.why } };
    }
  }
  /** Once for each real day and run. */
  function tellLimit(event, causes, who) {
    log("limit.reached", { key: `budget:${new Date().toISOString().slice(0, 10)}`, causes, place: event.place, campaign: event.campaign, who, data: { limit: "model_budget", reason: "The daily limit for the model is used up. Until the next day people get the fixed messages." } });
  }

  function agentFor(rule, event, ctx) {
    const handle = ctx?.agent?.id ?? ctx?.agent ?? rule?.handle;
    return agents.get(handle) ?? [...agents.values()].find((a) => a.kind === handle && covers(a.place, event.place));
  }
  /** What may come from outside: everything in an event that isn't trusted, and whatever a person may have written in any other one, whoever delivered it (CONTRACT.md 12.58). */
  const outsideOf = (event) => (event.trust === "untrusted" || event.based_on_untrusted === true || freeText(event) !== null ? outsideText(event.data, { captured: event.source === "capture", places: [event.place, ...(core.places?.() ?? [])] }) : "");

  /** ctx (optional): { agent: id, cause: id of the rule.matched event, signal: an AbortSignal that gives the call up }. A call that is given up while it waits costs nothing; the result is "slow".
   *  A rule with `urgent: true` goes ahead of all waiting calls. Never throws because of the model.
   *  `answered` is the id of the stored answer. It belongs to the causes of every action made from it: only so do its other stories and the untrusted mark come along. */
  async function handle(event, rule, facts = {}, ctx = {}) {
    const agent = agentFor(rule, event, ctx);
    const nothing = (failed) => ({ finding: "", reason: "", facts_used: [], proposals: [], failed });
    if (!agent) return nothing("unknown_agent");
    if (!covers(agent.place, event.place)) return nothing("outside_area");
    const cause = ctx.cause?.id ?? ctx.cause ?? event.id;
    const done = stored(event, rule, agent, "handle");
    if (done) return done;
    if (agent.kind === "coordinator") return coordinate(agent, event, rule, cause);
    if (healthByKind(event)) return passOn(agent, event, rule, facts, cause);
    return work({ agent, event, rule, facts, cancel: ctx.signal, causes: [cause], outside: outsideOf(event) });
  }

  function coordinate(agent, event, rule, cause) {
    const view = { read: core.read, run: core.now().run };
    const at = event.data?.about?.at ?? event.at;
    const findings = findingsAbout(view, { place: event.place, at });
    const ids = findings.map((e) => e.id);
    const quiet = (finding) => ({ finding, reason: "", facts_used: [], proposals: [] });
    // Only when somebody left a message to us. Otherwise everybody has already spoken for themselves.
    if (!findings.some((e) => e.data.left_to === agent.id)) return quiet("Nothing to join.");
    if (alreadyJoined(view, { agent, place: event.place, ids })) return quiet("These findings are already joined.");
    // Joined by code alone, from the findings' patterns. No model reads what another agent found.
    const facts = factsOf(findings), parts = [...new Set(findings.map((e) => e.data.finding_pattern))].filter((id) => id !== "nothing-to-say" && factsIn(id).every((f) => (facts[f]?.value ?? null) !== null));
    if (!parts.length) return quiet("Nothing to join.");
    const { text } = render({ pattern: "joined", parts, place: event.place, facts }), facts_used = [...new Set(parts.flatMap(factsIn))];
    const [m] = (rule?.actions ?? []).filter((a) => a.do === "message.staff" && agent.may[a.do]);
    const answer = { finding: text, finding_pattern: "joined", reason: titleOf(rule), facts_used, proposals: m ? [{ action: m.do, role: agent.reports_to.role, place: event.place, pattern: "joined", parts, text }] : [] };
    const said = log("agent.answered", { key: `result:${event.id}:${rule?.id}:${agent.id}:handle`, causes: [...new Set([cause, ...ids])].slice(0, 50), place: event.place, campaign: event.campaign, who: agent,
      data: { purpose: "handle", rule: rule?.id ?? null, for: event.id, about: { type: "agent.answered", at }, joined: ids, result: "ok", ...answer, facts: factList(facts, [...new Set([...facts_used, ...parts.flatMap((id) => belowFact(id, facts))])]), tokens_in: 0, tokens_out: 0, usd: 0, ms: 0 } });
    return { ...answer, answered: said.id };
  }

  /** Health by its kind: the sentence is chosen by code, and nobody's words go to a model. */
  function passOn(agent, event, rule, facts, cause) {
    const place = event.place, [found] = fitting({ kind: "safety", use: "message.staff", place, facts });
    if (!found) return { ...fallback({ agent, event }), failed: "no_pattern" };
    const { text } = render({ pattern: found.id, place, facts }), facts_used = factsIn(found.id);
    const [m] = (rule?.actions ?? []).filter((a) => a.do === "message.staff" && agent.may[a.do]);
    const answer = { finding: text, finding_pattern: found.id, reason: titleOf(rule), facts_used, proposals: m ? [{ action: m.do, role: agent.reports_to.role, place, pattern: found.id, text }] : [] };
    const said = log("agent.answered", { key: `result:${event.id}:${rule?.id}:${agent.id}:handle`, causes: [cause], place, campaign: event.campaign, who: agent,
      data: { purpose: "handle", rule: rule?.id ?? null, for: event.id, ...urgentOf(rule), about: { type: event.type, at: event.at }, result: "ok", model: null, without_model: "health", ...answer, facts: factList(facts, facts_used), tokens_in: 0, tokens_out: 0, usd: 0, ms: 0 } });
    return { ...answer, answered: said.id };
  }

  async function work({ agent, event, rule, facts, causes, outside, cancel }) {
    const about = { type: event.type, at: event.at };
    const allowed = menu(agent, rule, { event, facts }), places = placesFor(agent, event, facts);
    const check = { agent, rule, event, facts, outside };
    const result = { purpose: "handle", rule: rule?.id ?? null, for: event.id, ...urgentOf(rule), about };
    try {
      const { value, use, call, attempt, mark } = await ask({ purpose: "handle", cancel, who: agent, rule, event, causes, input: { agent, event, facts, allowed, places, outside },
        promptFor: (problems) => handlePrompt({ agent, rule, event, facts, outside, allowed, places, problems }),
        accept: (json) => { const r = checkAnswer(json, check); return r.none ? { none: true } : r.ok ? { value: r.answer } : { problems: r.problems }; } });
      // From here to the log nothing waits, so of two agents working at the same time one is always the first.
      const left = agent.joined_by && findingsAbout({ read: core.read, run: core.now().run }, { place: event.place, at: about.at, notBy: agent.id }).length ? agent.joined_by : undefined;
      const answer = { ...value, ...(mark.why && { reason: `${mark.why} ${value.reason ?? ""}`.trim() }), proposals: left ? value.proposals.filter((p) => p.action !== "message.staff") : value.proposals };
      const said = log("agent.answered", { key: `result:${event.id}:${rule?.id}:${agent.id}:handle`, causes, place: event.place, campaign: event.campaign, who: agent,
        data: { ...result, call, attempt, result: "ok", ...mark, ...answer, facts: factList(facts, [...new Set([...answer.facts_used, ...belowFact(answer.finding_pattern, facts)])]), left_to: left, ...use } });
      return { ...answer, answered: said.id, ...(left && { left_to: left }) };
    } catch (e) {
      if (!(e instanceof AgentProblem)) throw e;
      e.failed();
      return { ...fallback({ agent, event }), failed: e.code };
    }
  }

  /** After a restart, or when the same event comes again: the first result, without a new call (CONTRACT.md 12.3). */
  function stored(event, rule, agent, purpose) {
    const e = core.read({ type: ["agent.answered", "agent.failed"], chain: event.chain, run: core.now().run, limit: 500 })
      .find((x) => x.data.for === event.id && x.data.rule === (rule?.id ?? null) && x.data.agent === agent.id && x.data.purpose === purpose && x.data.last !== false);
    if (!e) return null;
    if (purpose === "judge") return e.type === "agent.failed" ? "failed" : e.data.answer;
    if (e.type === "agent.failed") return { ...fallback({ agent, event }), failed: e.data.result };
    const { finding, finding_pattern, reason, facts_used, proposals, left_to } = e.data;
    return { finding, finding_pattern, reason, facts_used, proposals, answered: e.id, ...(left_to && { left_to }) };
  }

  /** -> "yes" | "no" | "unsure" | "failed". ctx (optional): { rule, agent, cause, signal }, as for handle(). */
  async function judge(question, event, facts = {}, ctx = {}) {
    const rule = ctx.rule, who = agentFor(rule, event, ctx) ?? { id: "judge", name: "Judge", kind: "judge", role: "district" };
    const done = stored(event, rule, who, "judge");
    if (done) return done;
    if (healthByKind(event)) return "unsure";
    const causes = [ctx.cause?.id ?? ctx.cause ?? event.id], outside = outsideOf(event);
    try {
      const { value, use, call, attempt, mark } = await ask({ purpose: "judge", cancel: ctx.signal, who, rule, event, causes, input: { question, event, facts, outside },
        promptFor: () => judgePrompt({ question, event, facts, outside, urgent: rule?.urgent === true }),
        accept: (json) => json && Object.keys(json).join() === "answer" && ["yes", "no", "unsure"].includes(json.answer) ? { value: json.answer === "no" && wasCut(outside) ? "unsure" : json.answer } : { problems: ["the answer must be yes, no or unsure"] } });
      log("agent.answered", { key: `result:${event.id}:${rule?.id}:${who.id}:judge`, causes, place: event.place, campaign: event.campaign, who, data: { purpose: "judge", rule: rule?.id ?? null, for: event.id, ...urgentOf(rule), call, attempt, result: "ok", ...mark, answer: value, ...use } });
      return value;
    } catch (e) {
      if (!(e instanceof AgentProblem)) throw e;
      e.failed();
      return "failed";
    }
  }
  return { handle, judge, agents: () => [...agents.values()] };
}
/** The reason stands in the story, for everybody. Which rules an answer broke is for us: without the words that broke them, they could be a name. */
const reasonFor = (e) => (e.code === "rejected" ? { reason: "The answer didn't pass the checks.", problems: e.message.replace(/"[^"]*"/g, '"…"').slice(0, 600) } : { reason: e.message.slice(0, 600) });
