// What is true now, for one person's area, worked out from the log. The form is in ui/dev/API.md.
// Something nobody has told us is null with a reason ("not known"), never 0. 0 means: the feed covers this, and nothing came.
import { localDate, localTime, toInstant } from "../../../services/share/time.mjs";
import { NOT_IN_HCM } from "./hcm-topics.mjs";
import { coversPlace, maySee, NoAccess } from "./people.mjs";
import { makeTally } from "./tally.mjs";
import { SMALL } from "./visible.mjs";

const LATE = 60_000; // two heartbeats
const WAITS = 10_000; // an event the rules haven't looked at for this long: many reports at once, or a busy machine

/** What really goes out. `simulated` null: the gate doesn't say, so nobody may claim it. `nobody_real`: nothing reaches a real person, though email may arrive in the test inbox. */
export const sendingOf = (gate) => ({ simulated: gate?.simulated ?? null, ...(gate?.nobody_real !== undefined && { nobody_real: gate.nobody_real, channels: gate.channels }) });

/** Who answers when an agent reads a message, from the same settings the agents start with: "model", "prepared" (fixed answers of a stand-in) or "off". A model that gives no answer is told in the story itself. */
export const answersOf = (env = process.env) => (env.ENGINE_REAL_MODEL ? "model" : env.ENGINE_THINK === "off" ? "off" : "prepared");

/** parts: { gate, agents, feeder }, whatever there is. `modeOf` and `partsOf` are shared by everybody; the rest is per area. */
export function makeStatus(core, parts, { seal } = {}) {
  let tally = null;
  function modeOf() {
    try {
      const m = parts.gate?.mode(); return { value: m ? m.mode : "stopped", since: m?.since ?? null, ...(stoppedByItself() && { reason: stoppedByItself() }) };
    } catch { return { value: null, since: null }; } // the page shows a mode that can't be read as stopped
  }
  const latest = (type) => core.read({ type, latest: true, limit: 1 })[0];
  /** The engine stopped itself (a damaged log, a full disk) and waits for a person, also when the trouble is over and after a restart. The reason, or null. */
  function stoppedByItself() {
    const now = gateStatus()?.halted; if (now) return now;
    const m = latest("engine.mode_changed"); return m?.data.mode === "stopped" && m.actor.kind !== "person" ? m.data.reason ?? "The engine stopped itself." : null;
  }
  const old = (iso) => iso !== null && Date.now() - Date.parse(iso) > LATE;
  /** Asked or begun, and no result for too long: since when, or null. */
  function overdue(open, closed, id) {
    const done = new Set(core.read({ type: closed, latest: true, limit: 200 }).map(id));
    return core.read({ type: open, latest: true, limit: 50 }).filter((e) => !done.has(id(e)) && old(e.recorded_at)).at(-1)?.recorded_at ?? null;
  }
  /** What the gate says about itself; null without a gate. One that can't say counts as trouble, never as fine. */
  const gateStatus = () => { try { return parts.gate?.status() ?? null; } catch { return { policy_problem: "The gate can't say whether the access rules work." }; } };
  function partsOf() {
    const subs = core.subscriptions.state(), parked = core.subscriptions.parked(), f = parts.feeder?.state();
    const lines = subs.filter((s) => ["gate", "gate-first"].includes(s.name)), worst = (k) => Math.max(...lines.map((s) => s[k])), beat = core.ticks ?? {};
    // The gate's two lines as one part: the one that is worse off counts. "gate-first" looks for reports about a child's health.
    const rules = lines.some((s) => s.name === "gate") ? { tries: worst("tries"), parked: worst("parked"), behind: worst("behind"), waiting_since: lines.map((s) => s.waiting_since).filter(Boolean).sort()[0] ?? null } : null;
    const g = gateStatus(), policy = g?.policy_problem ?? null, ownError = g?.last_problem && !old(g.last_problem.at) ? "The gate had an error of its own a moment ago." : null; // the details stay in the engine's output
    const waits = rules?.waiting_since ? Date.now() - Date.parse(rules.waiting_since) : 0, slow = waits > WAITS ? `${rules.behind} ${rules.behind === 1 ? "event is" : "events are"} waiting for the rules, the oldest for ${Math.round(waits / 1000)} seconds. None is lost.` : null;
    const part = (name, known, late, last_at, reason = null) => ({ part: name, state: late ? "late" : known ? "ok" : "not_known", last_at: last_at ?? null, reason });
    const from = (type, closed, id, name, gone, none) => { const last = latest(closed), since = overdue(type, closed, id); return last || since ? part(name, !!last, !!since, last?.recorded_at, since ? gone : null) : { ...part(name, false, false, null, none), unused: true }; }; // unused: nobody needed it yet, which is no trouble
    return [
      f ? part("feeder", f.last_at !== null, !f.ok || old(f.last_at), f.last_at, f.ok ? null : "The prepared data can't be brought in.") : part("feeder", false, false, null, "There is no prepared data."),
      rules ? part("rules", true, rules.tries > 0 || rules.parked > 0 || !!slow || !!ownError, rules.waiting_since ?? latest(["engine.heartbeat", "engine.started"])?.recorded_at, parked.length ? `${parked.length} ${parked.length === 1 ? "event" : "events"} failed again and again and ${parked.length === 1 ? "waits" : "wait"} for a person.` : rules.tries ? "An event keeps failing and is being tried again." : ownError ?? slow) : part("rules", false, false, null, "The rules aren't running."),
      from("agent.called", ["agent.answered", "agent.failed"], (e) => e.data.call ?? e.cause, "agents", "An agent hasn't answered.", "No agent has been asked yet."),
      from("action.started", ["action.done", "action.failed", "action.unsure"], (e) => e.data.action_id, "connectors", "A message was handed over and there is no result.", "Nothing has been sent yet."),
      part("approvals", beat.gate_at !== undefined, !!policy || !!beat.gate_error || (beat.gate_at !== undefined && old(beat.gate_at)), beat.gate_at, policy ? policy : beat.gate_error ? "Requests can't be checked for their time limit." : null),
    ];
  }
  const count = (list) => list.filter((x) => x.can_answer).length;
  const orNull = (work) => { try { return work(); } catch { return null; } };

  function status(who) {
    if (!maySee(who)) throw new NoAccess(403, "role", "This page isn't open to your role.");
    const now = core.now(), feed = parts.feeder?.feed, zone = feed?.time_zone ?? "UTC"; tally ??= makeTally(core.log, zone);
    const t = tally(now.run, who.place), day = localDate(now.at, zone), d = t.days[day] ?? {};
    const inFeed = feed && now.at <= feed.to && now.at >= feed.from, given = (type) => inFeed && feed.provides.includes(type), as_of = now.at;
    const value = (n, type, more = {}) => {
      const stand_in = t.simulated.has(type);
      if (n !== undefined) return { value: n, as_of, stand_in, ...more };
      return given(type) ? { value: 0, as_of, stand_in, ...more } : { value: null, as_of, stand_in, reason: feed ? "The prepared data doesn't say." : "There is no prepared data.", ...more };
    };
    const simulated = (n, type) => value(n, type, { stand_in: true, note: NOT_IN_HCM });
    const from = feed?.known_from?.["sync.up"], early = d.workers === undefined && from && localTime(now.at, zone) < from && (!feed.work_days || feed.work_days.includes(day));
    const signIns = simulated(d.sign_ins, "login");
    const last = (l) => l ? { value: l.at, as_of, stand_in: l.stand_in } : { value: null, as_of, stand_in: false, reason: "Nothing has arrived yet." };
    const waiting = orNull(() => parts.gate?.waiting(who)), unseen = orNull(() => parts.gate?.unseen(who));
    return {
      campaign: { name: feed?.campaign ?? null, from: feed?.from.slice(0, 10) ?? null, to: feed?.to.slice(0, 10) ?? null },
      time_zone: zone,
      ...(feed?.example && now.at >= feed.example.from && coversPlace(who, feed.example.place) && { example: { title: feed.example.title, place: feed.example.place, from: feed.example.from, to: feed.example.to } }), // the figures are lower because of it
      clock: { at: now.at, speed: now.speed, replay: now.replay, ended: core.clock.ended(), waits_for_person: now.held.includes("person"), catching_up: now.held.includes("feeder") },
      real_time: new Date().toISOString(),
      run: seal ? seal.seal("run", String(now.run)) : String(now.run),
      mode: modeOf(),
      sending: sendingOf(gateStatus()),
      answers: answersOf(),
      ...(gateStatus()?.demo_rules?.length && { demo_rules: gateStatus().demo_rules }),
      today: {
        from: toInstant(day, "00:00", zone).toISOString(), to: now.at,
        ...(feed?.work_days && { work_day: feed.work_days.includes(day), next_work_day: feed.work_days.find((d) => d > day) ?? null }), // left out if the data doesn't say
        records: value(d.records, "visit.recorded_batch"),
        workers_sent: t.uncounted.has(day) ? { value: null, as_of, stand_in: t.simulated.has("sync.up"), reason: "Only hourly counts are known, and those can't be added up to people." } : early ? { value: null, as_of, stand_in: false, reason: `The data says this only from ${from} on.` } : value(d.workers, "sync.up"),
        phones_fetched: simulated(d.phones, "sync.down"),
        sign_ins: signIns.value > 0 && signIns.value < SMALL ? { ...signIns, value: null, under: SMALL } : signIns,
        last_data: last(t.last),
      },
      records_total: value(t.records ?? undefined, "visit.recorded_batch"),
      last_data_by_place: (feed?.places ?? []).filter((p) => p.split("/").length === 3 && coversPlace(who, p)).map((p) => ({ place: p, ...last(t.places.get(p)) })),
      parts: partsOf(),
      log: core.trustworthy(),
      waiting_for_me: waiting ? count(waiting.items) : null,
      unseen_reports: unseen ? unseen.length : null,
    };
  }
  return { status, modeOf, partsOf, stoppedByItself, policyProblem: () => gateStatus()?.policy_problem ?? null };
}
