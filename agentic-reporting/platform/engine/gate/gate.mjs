// Puts the gate together. createGate() makes one; api.mjs holds the one the engine uses.
import { randomUUID } from "node:crypto";
import { loadActions } from "./actions.mjs";
import { answer, askAgain, find, settle, watchTime } from "./answers.mjs";
import { canPropose, checkByHand, proposeByHand, remind } from "./byhand.mjs";
import { standIns } from "./connectors.mjs";
import { deliver, settleAfterRestart } from "./deliver.mjs";
import { loadDirectory } from "./directory.mjs";
import { createFacts } from "./facts.mjs";
import { handleMatch, onEvent, onFirst, tellUnchecked } from "./handle.mjs";
import { MODES, createLedger } from "./ledger.mjs";
import { heldIn, tellFloods, tellHeldBack } from "./held.mjs";
import { placeAt } from "./places.mjs";
import { tellWaiting } from "./waits.mjs";
import { propose } from "./propose.mjs";
import { care, markSeen, requestOf, unseen, waiting } from "./requests.mjs";
import { callArea } from "./calls.mjs";
import { collectCalls } from "./collect.mjs";
import { createRights, personId } from "./rights.mjs";
import { isWritten, loadRules } from "./rules.mjs";
import { allowsMore } from "./limits.mjs";
import { answerDesk, askWarehouse, checkWarehouse, deskStep, warehouseFor } from "./warehouse.mjs";

const AT_ONCE = 8;
const problem = (code, text) => Object.assign(new Error(text), { code });

/**
 * core: Core's functions. agents: { handle, judge, agents, textProblems, render }. places: every place of the campaign.
 * connectors: only for tests and later for real ones; without it they are stand-ins that write to `outbox`.
 */
export function createGate({ core, agents, places, targets, timeZone = "Africa/Lagos", rulesDir, outbox, connectors, email, calls, callsAfter, tenant, policyFile, actionsFile, directoryFile, askExpiresSeconds, connectorDelayMs, sendLimitMs, agentLimitMs, realNow = Date.now, say = console.error }) {
  const lines = { ...(connectors ?? standIns({ outbox, delayMs: connectorDelayMs })), ...(email && { email }), ...(calls && { call: calls }) };
  if ((askExpiresSeconds || connectorDelayMs) && Object.values(lines).some((c) => !c.stand_in && c !== calls)) throw problem("TEST_SETTINGS", "The test settings are only possible while every connector is a stand-in.");
  const rights = createRights({ tenant, file: policyFile, own: () => actions.rights }), actions = loadActions({ file: actionsFile, knows: rights.knows }), directory = loadDirectory({ file: directoryFile, places }), ledger = createLedger(core);
  const facts = createFacts({ core, ledger, rights, targets, places, timeZone });
  const rules = loadRules({ dir: rulesDir, actions, directory, factNames: facts.names, agents: agents.agents(), withCalls: Boolean(calls) });
  const simulated = Object.values(lines).every((c) => c.stand_in === true || c === calls); // nothing really goes out; a call only rings on our own page
  /** Nobody real can get anything: each channel is a stand-in, or it is email to our own test inbox, which proves that itself (email.mjs). */
  if (calls && calls.own_page !== true) throw problem("CALL_LINE", "A call may only ring on our own call page.");
  const nobodyReal = Object.entries(lines).every(([name, c]) => c.stand_in === true || (name === "email" && c.test_inbox === true && c === email) || (name === "call" && c.own_page === true && c === calls));
  if (allowsMore(rules) && !nobodyReal) throw problem("DEMO_LIMITS", "The rules in use allow more messages than usual. That is only possible for a demo, while every connector is a stand-in or our test inbox. Use the normal rules (gate/rules), or stand-in connectors.");
  email?.check();
  /** Rules with a short time for a demo, so that the pages can say so. */
  const demoRules = rules.list.filter((r) => r.once_per?.after_answer_minutes || r.reports_per_hour).map((r) => ({ rule: r.id, ...(r.once_per?.after_answer_minutes && { after_answer_minutes: r.once_per.after_answer_minutes }), ...(r.reports_per_hour && { reports_per_hour: r.reports_per_hour }) }));
  const busy = new Set(), queue = []; let depth = 0, halted = null, working = 0, lastProblem = null;

  /** What becomes of a message on this way: only shown here, in our test inbox, or really sent. */
  const kindOf = (c) => (c.stand_in === true ? "preview" : c.test_inbox === true ? "test_inbox" : c.own_page === true ? "own_page" : "real");

  const ctx = {
    connectorKind: (name) => (lines[name] ? kindOf(lines[name]) : undefined),
    core, ledger, rights, directory, actions, rules, facts, connectors: lines, agents: agents.agents(), timeZone, askExpiresSeconds, sendLimitMs, agentLimitMs, realNow, say, outgoing: [], toHandle: [], unstored: [], lookedAt: 0, asked: new Map(), track: (p) => track(p),
    /** Who is rung about reports by call, and when (collect.mjs); null: nobody. */
    collecting: calls && rules.calls ? { ...rules.calls, ...(callsAfter && { callers: callsAfter }) } : null, spokenReport: (x) => agents.spokenReport(x), spokenLine: (id, x) => agents.spokenLine(id, x),
    askAgent: (...a) => agents.handle(...a), askJudge: (...a) => agents.judge(...a), render: (x) => agents.render({ ...x, timeZone }),
    agentTextProblems(text, { performer, facts: known, facts_used }) {
      const used = Object.fromEntries(known.filter((f) => !facts_used || facts_used.includes(f.fact)).map((f) => [f.fact, f]));
      return agents.textProblems(text, { places: directory.allPlaces().filter((p) => p === performer.place || p.startsWith(`${performer.place}/`)), used, taint: new Set() });
    },
    placeOf: (name, place) => (name === "event.place" ? place : placeAt(place, name.slice(6))),
    problem(text) { lastProblem = { at: new Date().toISOString(), text }; say(text); },
    /** Something is wrong, and no person has stopped anything. */
    trouble() { try { return waitsForPerson() || !core.trustworthy().ok; } catch { return true; } },
    /** Stopped as well when the log can't be trusted, or the mode can't be read. */
    mode() { try { return halted || !core.trustworthy().ok ? "stopped" : ledger.mode().mode; } catch { return "stopped"; } },
    emit: (type, { actor = { kind: "system", id: "gate" }, stand_in = false, ...e }) => core.append({ type, source: "gate", stand_in, trust: "trusted", actor, ...e }),
    /** Everything in `work` is stored, or nothing. Connectors and agents hear of it only after that. */
    tx(work) {
      if (depth) return work();
      depth++;
      let out;
      try { out = core.transaction(work); }
      catch (e) { ctx.outgoing.length = 0; ctx.toHandle.length = 0; ledger.reset(); throw e; }
      finally { depth--; }
      for (const started of ctx.outgoing.splice(0)) track(deliver(ctx, started));
      for (const id of ctx.toHandle.splice(0)) enqueue(id);
      return out;
    },
  };
  /** Several small pieces of work in one write to the disk: many reports whose time is up at the same moment don't each wait for it. One that fails doesn't take the others with it. */
  const later = [];
  ctx.soon = (piece) => track(new Promise((done, no) => { later.push({ piece, done, no }); if (later.length === 1) setImmediate(together); }));
  function together() {
    const taken = [], out = []; let bad = false;
    try { ctx.tx(() => { for (const end = Date.now() + 250; later.length && Date.now() < end;) { const one = later.shift(); taken.push(one); out.push(one.piece()); } }); } catch { bad = true; }
    if (bad && !taken.length) taken.push(later.shift()); // the write couldn't even begin: one at a time says so, instead of trying for ever
    taken.forEach((one, i) => { if (!bad) return one.done(out[i]); try { one.done(ctx.tx(one.piece)); } catch (e) { one.no(e); } });
    if (later.length) setImmediate(together);
  }
  /** The fast lane goes through everything that has arrived before the normal line takes its next event. */
  let firstSeq = 0;
  function catchUpFirst() {
    const last = core.read({ latest: true, limit: 1 })[0]?.seq ?? 0; if (last <= firstSeq) return;
    for (let more = true; more;) {
      const page = core.read({ after: firstSeq, limit: 1000 }); more = page.length === 1000;
      for (const e of page) { firstSeq = e.seq; if (isWritten(e)) try { onFirst(ctx, e); } catch (x) { ctx.problem(`The fast lane failed for ${e.id}: ${x.message}`); } } // Core's own line tries it again, and the normal line meets it too
    }
    firstSeq = Math.max(firstSeq, last);
  }
  /** One match, and after it what only makes sense once the other rules are done. */
  const work = (id) => handleMatch(ctx, id).then(() => { tellUnchecked(ctx); tellWaiting(ctx); }).catch((e) => ctx.problem(`The match ${id} couldn't be handled: ${e.message}`));
  const track = (p) => { busy.add(p); const over = () => busy.delete(p); p.then(over, over); return p; };
  const waitingIds = new Set();
  function enqueue(id) {
    if (waitingIds.has(id)) return;
    waitingIds.add(id);
    // What may be about somebody's health doesn't stand in line behind anything else. The model takes such questions first, too.
    const m = ledger.match(id)?.event;
    if (rules.get(m?.data.rule)?.urgent) return void track(work(id).finally(() => { waitingIds.delete(id); ctx.asked.delete(`${m.data.rule}:${m.data.event}`); }));
    queue.push(id); next();
  }
  function next() {
    while (working < AT_ONCE && queue.length) {
      const id = queue.shift(); working++;
      track(work(id).finally(() => { working--; waitingIds.delete(id); next(); }));
    }
  }

  /** Events that came while the gate was halted by trouble, by id. They get their turn once it goes on (CONTRACT.md, 44: every report ends with somebody). */
  const missed = new Set();
  const waitsForPerson = () => { const m = ledger.mode(); return Boolean(halted) || (m.mode === "stopped" && m.decided !== "stopped"); };
  const untouched = (r) => r && !r.matches.length && !r.repeats.length && !r.why;
  function makeUp() {
    while (ctx.unstored.length) { ctx.unstored[0](); ctx.unstored.shift(); }
    if (ctx.trouble()) return;
    for (const id of [...missed].slice(0, 50)) { onEvent(ctx, core.get(id)); missed.delete(id); }
    if (ctx.mode() === "stopped") return;
    const { run } = core.now(), reports = ledger.reports();
    for (const m of ledger.matches()) if (!m.handled && m.event.run === run && !waitingIds.has(m.event.id) && reports.get(m.event.data.report)?.unchecked !== m) enqueue(m.event.id);
  }

  function followUps() {
    const { at, run } = core.now();
    if (ctx.mode() === "stopped") return; // due later, once the engine works again
    for (const f of ledger.followUps()) if (!f.closed && !f.due && f.run === run && f.due_at <= at)
      ctx.tx(() => (f.hand ? remind(ctx, f) : ctx.emit("follow_up.due", { causes: [f.done.id], key: `due:${f.id}`, place: f.place, campaign: f.done.campaign, data: { follow_up: f.id, reason: f.done.data.text } })));
  }

  return {
    onEvent(event) { if (waitsForPerson()) return void missed.add(event.id); catchUpFirst(); onEvent(ctx, event); ctx.lookedAt = event.seq; },
    /** The fast lane, a line of its own in Core: only reports, and only the rules about somebody's health. */
    onFirst(event) { if (waitsForPerson()) return; catchUpFirst(); onFirst(ctx, event); },
    propose: (p) => propose(ctx, p),
    canPropose: (who, o) => canPropose(ctx, who, o), checkByHand: (who, body, o) => checkByHand(ctx, who, body, o), proposeByHand: (who, body, o) => proposeByHand(ctx, who, body, o),
    warehouse: { list: (who) => warehouseFor(ctx, who), check: (who, body, o) => checkWarehouse(ctx, who, body, o), ask: (who, body, o) => askWarehouse(ctx, who, body, o), step: (who, x) => deskStep(ctx, who, x), answer: (who, x) => answerDesk(ctx, who, x) },
    answer: (a) => answer(ctx, a), settle: (a) => settle(ctx, a), askAgain: (a) => askAgain(ctx, a),
    callArea: (who, text) => callArea(ctx, who, text), fact: facts.fact, mode: ctx.mode, modeSince: () => ledger.mode().since,
    /** A person changes the mode. The answer comes once it is stored, and names what is already with a connector. */
    setMode(mode, who) {
      if (!MODES.includes(mode)) throw problem("MODE", `The mode is one of ${MODES.join(", ")}.`);
      const may = rights.mayEngine(who, "engine.mode"); if (!may.ok) throw problem("ROLE", may.text);
      const whole = core.trustworthy();
      if (mode !== "stopped" && !whole.ok) throw problem("HALTED", whole.reason);
      halted = null; // what stopped the engine is over, and a person decided to go on
      return ctx.tx(() => ctx.emit("engine.mode_changed", { key: `mode:${randomUUID()}`, actor: { kind: "person", id: personId(who), role: rights.person(who).role },
        data: { mode, was: ledger.mode().mode, in_flight: ledger.actions().filter((a) => a.started && !a.end).map((a) => ({ label: a.proposed.data.label, to: a.proposed.data.to && { role: a.proposed.data.to.role, role_label: a.proposed.data.to.role_label, place: a.proposed.data.to.place } })) } }));
    },
    /** Before anything else after a start: what is left over from last time. */
    start() {
      ledger.reset();
      if (!core.trustworthy().ok) { halted = core.trustworthy().reason; return; }
      for (const { file, hash } of rules.files) if (ledger.fileHash(file) !== hash) ctx.tx(() => ctx.emit("rules.changed", { key: `rules:${randomUUID()}`, data: { file, hash } }));
      // The very first start only writes down what the engine would do, until a person decides otherwise (CONTRACT.md, 8.1).
      if (!ledger.mode().since) ctx.tx(() => ctx.emit("engine.mode_changed", { key: "mode:first-start", data: { mode: "log_only", was: "stopped", reason: "The very first start." } }));
      settleAfterRestart(ctx);
      watchTime(ctx);
      for (const m of ledger.matches()) if (!m.handled && m.event.run === core.now().run) enqueue(m.event.id);
      // Reports whose health question was under way when the engine ended: the fast lane has passed them already.
      for (const r of ledger.reports().values()) if (!r.matches.length && !r.why) { onFirst(ctx, r.event); if (untouched(r) && r.event.run === core.now().run) missed.add(r.event.id); }
      firstSeq = core.read({ latest: true, limit: 1 })[0]?.seq ?? 0;
    },
    /** About once a second. */
    tick() { makeUp(); if (halted) return; tellUnchecked(ctx); tellWaiting(ctx); tellFloods(ctx); watchTime(ctx); followUps(); tellHeldBack(ctx); collectCalls(ctx); },
    stop(reason) {
      halted = String(reason ?? "The engine was stopped.");
      try { ctx.tx(() => ctx.emit("engine.mode_changed", { key: `mode:${randomUUID()}`, data: { mode: "stopped", reason: halted } })); } catch (e) { ctx.problem(`The stop couldn't be written: ${e.message}`); }
    },
    waiting: (who) => waiting(ctx, who),
    request: (id, who) => { const a = find(ctx, id); return a && (a.asked || a.end?.type === "action.unsure") && rights.covers(who, a.proposed.place) ? requestOf(ctx, a, who) : null; },
    unhandled: (who) => unseen(ctx, who), canReply(who, events) { return [...new Set(events.filter((e) => ["action.done", "action.unsure", "action.settled"].includes(e.type) && e.data.to && rights.covers(who, e.place)).map((e) => e.data.action_id))]; },
    markSeen: ({ id, who }) => markSeen(ctx, { id, who, personId }),
    care: (chain, who, { instead } = {}) => care(ctx, { chain, who, instead: instead === true, personId }),
    held: (id, who) => heldIn(ctx, id, who),
    rules: () => rules.list, actions: () => ({ actions: actions.list(), facts: facts.list(), roles: directory.roles() }),
    mayEngine: rights.mayEngine, personId,
    status: () => ({ handling: working + queue.length, delivering: busy.size, last_problem: lastProblem, halted, policy_problem: rights.trouble(), simulated, nobody_real: nobodyReal, channels: Object.fromEntries(Object.entries(lines).map(([name, c]) => [name, kindOf(c)])), ...(ctx.collecting && { collecting_calls: ctx.collecting }), ...(demoRules.length && { demo_rules: demoRules }), ...(Object.keys(rules.limits).length && { demo_limits: rules.limits }), test_settings: { ...(askExpiresSeconds && { ENGINE_ASK_EXPIRES_SECONDS: askExpiresSeconds }), ...(connectorDelayMs && { ENGINE_CONNECTOR_DELAY_MS: connectorDelayMs }) } }),
    /** Until nothing of ours is under way. For tests and for a clean end. */
    async idle() { while (busy.size) await Promise.allSettled([...busy]); },
  };
}
