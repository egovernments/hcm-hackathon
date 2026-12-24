// What the log says about actions, matches, follow-ups and the mode, kept ready for quick questions.
// Only a copy: it follows the log and can be thrown away at any time. Nothing here is known that the log doesn't hold.
import { isReport, isWritten } from "./rules.mjs";

export const MODES = ["stopped", "log_only", "ask_first", "normal"];
const ENDS = { "action.refused": "refused", "action.logged_only": "logged", "action.alerted": "alerted", "action.rejected": "rejected", "action.expired": "expired", "action.done": "done", "action.failed": "failed", "action.unsure": "unsure", "action.settled": "settled" };

/** How a call to a person ends (core/calls.mjs). */
const CALL_ENDS = new Set(["call.answered", "call.not_answered", "call.missed"]);

/** The engine stopped itself because of trouble. That is no decision about the reports of that time: they get their turn later. */
export const byTrouble = (e) => e.data.mode === "stopped" && e.actor.kind !== "person";

export function createLedger(core) {
  let s;
  const reset = () => { s = { seq: 0, actions: new Map(), matches: new Map(), follow: new Map(), taken: new Map(), limits: new Map(), files: new Map(), reports: new Map(), replies: new Map(), calls: { reports: [], collected: [] }, mode: null, since: null, decided: null }; };
  reset();
  /** Reads what is new. Called before every question. */
  function sync() {
    for (;;) {
      const page = core.read({ after: s.seq, limit: 5000 });
      for (const e of page) { apply(e); s.seq = e.seq; }
      if (page.length < 5000) return s;
    }
  }
  function apply(e) {
    if (e.type === "reply.received") s.replies.set(e.chain, [...(s.replies.get(e.chain) ?? []), e]);
    if (isWritten(e)) { if (isReport(e) && e.type !== "reply.received" && e.data.channel === "call") s.calls.reports.push(e);
      s.reports.set(e.id, { event: e, why: s.decided === "stopped" || s.decided === null ? "stopped" : e.data.catch_up ? "jump" : null, told: null, seen: null, seenBy: [], matches: [], repeats: [], unchecked: null, unclear: null }); return; }
    if (e.source === "core" && CALL_ENDS.has(e.type)) { const a = s.actions.get(e.data.action_id); if (a) a.call ??= e; return; }
    if (e.source !== "gate") return; // nobody else decides about actions
    if (e.type === "engine.mode_changed") { s.mode = MODES.includes(e.data.mode) ? e.data.mode : "stopped"; s.since = e.recorded_at; if (!byTrouble(e)) s.decided = s.mode; }
    else if (e.type === "rules.changed") s.files.set(e.data.file, e.data.hash);
    else if (e.type === "call.collected") s.calls.collected.push(e);
    else if (e.type === "report.taken") s.taken.set(e.chain, [...(s.taken.get(e.chain) ?? []), e]);
    else if (e.type === "report.seen") { const r = s.reports.get(e.data.report); if (r) { r.seen ??= e; r.seenBy.push(e); } }
    else if (e.type === "limit.reached") s.limits.set(e.id, { event: e, held: [], told: false });
    else if (e.type === "rule.matched") { const m = { event: e, handled: false, unsure: e.data.unsure, again: [], actions: [] }; s.matches.set(e.id, m); s.reports.get(e.data.report)?.matches.push(m); }
    else if (e.type === "rule.skipped") skipped(e);
    else if (e.type === "follow_up.due") { const f = s.follow.get(e.data.follow_up); if (f) f.due = e; }
    else if (e.type === "follow_up.closed") { const f = s.follow.get(e.data.follow_up); if (f) f.closed = e; }
    else action(e);
  }
  function skipped(e) {
    const m = s.matches.get(e.cause), r = s.reports.get(e.data.report);
    const judged = s.matches.get(e.data.match); if (judged) judged.handled = true;
    if (m && e.data.again) { m.again.push(e); r?.repeats.push(m); }
    else if (m && e.data.why !== "unchecked") m.handled = true;
    if (r && e.data.why === "unchecked") r.unchecked = m; // what follows from it comes once the other rules are done
    if (r && e.data.why === "unclear") r.unclear = e;
    if (r && e.data.why === "stopped") r.why = "stopped";
  }
  function action(e) {
    const id = e.data.action_id;
    if (e.type === "action.proposed") {
      s.actions.set(id, { id, run: e.run, proposed: e, asked: null, last: null, approved: null, started: null, end: null, settled: null, state: "proposed", next: null });
      const m = s.matches.get(e.cause); if (m) { if (!e.data.message_follows) m.handled = true; m.actions.push(id); // the message still has to come, also after a restart
        if (["if_unsure", "if_no"].includes(e.data.list)) m.unsure = true; }
      const r = e.data.proposed_by && s.reports.get(e.cause); if (r) r.proposal = id;
      const l = s.limits.get(e.cause); if (l && e.data.collected) l.told = true;
      const old = s.actions.get(e.data.again_of); if (old) old.next = id;
      return;
    }
    const a = s.actions.get(id); if (!a) return;
    if (e.type === "action.asked") { a.asked = a.last = e; a.state = "waiting"; }
    else if (e.type === "action.escalated") a.last = e;
    else if (e.type === "action.approved") { a.approved = e; a.state = "approved"; }
    else if (e.type === "action.started") { a.started = e; a.state = "started"; }
    else if (ENDS[e.type]) { // anything else about an action, such as a refused answer, doesn't change its state
      a.state = ENDS[e.type];
      if (e.type === "action.settled") a.settled = e; else a.end = e;
      if (e.type === "action.alerted" && a.proposed.data.list === "if_no") { const r = s.reports.get(s.matches.get(a.proposed.cause)?.event.data.report); if (r) r.told ??= e; }
      const l = s.limits.get(e.data.limit_event); if (l) l.held.push(a);
      if (e.type === "action.done" && e.data.due_at) s.follow.set(id, { id, chains: e.chains, run: e.run, due_at: e.data.due_at, place: e.place, hand: Boolean(e.data.proposed_by), done: e, due: null, closed: null });
    }
  }
  return {
    sync, reset,
    action: (id) => sync().actions.get(id),
    actions: () => [...sync().actions.values()],
    /** By id, for many questions at once: read the log once, not for each. */
    actionsById: () => sync().actions,
    match: (id) => sync().matches.get(id),
    matches: () => [...sync().matches.values()],
    limits: () => [...sync().limits.values()],
    followUps: () => [...sync().follow.values()],
    /** What came in by call, and every collection of it that somebody was rung about (collect.mjs). */
    calls: () => sync().calls,
    /** Every report.taken of a story, the present one last. */
    taken: (chain) => sync().taken.get(chain) ?? [],
    /** `hand`: a person set it for themself. It says nothing about a request for medicine, so the rules don't count it. */
    openFollowUps: (chain) => [...sync().follow.values()].filter((f) => !f.closed && f.run === core.now().run && f.chains.includes(chain)),
    reports: () => sync().reports,
    /** Every answer in a story, the latest last. */
    replies: (chain) => sync().replies.get(chain) ?? [],
    fileHash: (file) => sync().files.get(file),
    mode: () => { const { mode, since, decided } = sync(); return { mode: mode ?? "stopped", since, decided: decided ?? "stopped" }; },
  };
}
