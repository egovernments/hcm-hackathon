// Puts log, subscriptions and clock together. index.mjs makes the real one; a test makes its own with createCore().
import { randomBytes } from "node:crypto";
import { makeSeal, pageKey } from "./seal.mjs";
import { openLog } from "./log.mjs";
import { makeClock } from "./clock.mjs";
import { makeSubscriptions } from "./subscriptions.mjs";
import { makeStatus } from "./status.mjs";

const SYSTEM = { kind: "system", id: "core" };

/** Without `file` everything is in memory. `at` and `speed` set the clock of a log that has none yet. */
export function createCore({ file, at, speed, pauses, timeout, say, keyFile } = {}) {
  const clock = makeClock({ at, speed });
  const log = openLog(file, { nowMs: clock.ms, run: () => clock.now().run });
  const start = log.read({ type: "clock.changed", latest: true, limit: 1 })[0];
  if (start) { // Campaign time goes on where the log ends; the time the engine was off doesn't count.
    const at = log.read({ after: start.seq, latest: true, limit: 500 }).reduce((a, e) => (e.at > a ? e.at : a), start.data.at);
    const jump = start.data.jumped ? start : log.read({ type: "clock.changed", latest: true, limit: 5000 }).find((e) => e.data.jumped && e.data.run === start.data.run);
    clock.set({ at, speed: start.data.speed, run: start.data.run, from: jump?.data.at });
  }
  const chain = log.verify();
  const subscriptions = makeSubscriptions(log, { pauses, timeout, say });
  const core = {
    log, clock, subscriptions,
    // trouble: another reason why nothing may be done, such as no room on the disk
    parts: {}, ticks: {}, trouble: null, seal: makeSeal(pageKey(keyFile)),
    append: log.append, transaction: log.transaction, read: log.read, get: log.byId, subscribe: subscriptions.subscribe,
    now: clock.now,
    /** Is the log whole and writable? Without a yes no action may start. */
    trustworthy() {
      if (!chain.ok) return { ok: false, reason: `The event log is damaged. ${chain.text}` };
      const w = log.writeError(); if (!w && core.trouble) return { ok: false, reason: core.trouble };
      return w ? { ok: false, reason: `The event log couldn't be written at ${w.at}: ${w.message}` } : { ok: true, reason: null };
    },
    /** The first clock.changed of a new log, so that the log alone says where the replay began. */
    begin() { if (!log.read({ type: "clock.changed", limit: 1 }).length) log.append({ type: "clock.changed", source: "core", key: "clock:begin", stand_in: true, trust: "trusted", actor: SYSTEM, data: { ...clock.plan(), jumped: true } }); },
    /** { at, speed } as asked for by a person. Written first, then done. */
    setClock({ at: to, speed: s, fresh }, actor = SYSTEM) {
      const p = clock.plan({ at: to, speed: s, fresh });
      // The event's own time is now; where the clock goes stands in its data.
      const e = log.append({ type: "clock.changed", source: "core", key: `clock:${Date.now()}:${randomBytes(4).toString("hex")}`, stand_in: true, trust: "trusted", actor, data: p });
      clock.set({ ...p, from: p.jumped ? p.at : undefined });
      core.parts.feeder?.tick(); // what lies in between comes at once, before anybody acts on half of it
      return e;
    },
    close() { subscriptions.stop(); log.close(); },
  };
  Object.assign(core, makeStatus(core, core.parts, { seal: core.seal }));
  return core;
}
