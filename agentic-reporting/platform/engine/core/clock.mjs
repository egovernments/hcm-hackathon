// The campaign's time. A past campaign is replayed as if it were live: campaign time runs at `speed` (0 = stopped) from a base point.
// The clock's state is the last clock.changed event, so a restart reads it back from the log.
// Time only moves forward within a run. Going back starts a new run: old events stay, and every event says which run it belongs to.
export const SPEEDS = [0, 1, 60, 600];
export const FIRST_AT = "2026-07-02T06:00:00.000Z";

export class ClockError extends Error { constructor(message) { super(message); this.name = "ClockError"; this.code = "CLOCK"; } }

export function makeClock({ at = FIRST_AT, speed = 0, end = null } = {}) {
  let base = { at: Date.parse(at), real: performance.now(), speed, run: 1 }, from = Date.parse(at); // from: where this stretch began, by a start or a jump. What the feeder brings from before it is "caught up".
  const holds = new Set();
  let last = end && Date.parse(end);
  const ms = () => { const t = base.at + (holds.size ? 0 : (performance.now() - base.real) * base.speed); return last === null ? t : Math.min(t, Math.max(last, base.at)); };
  return {
    ms,
    now: () => ({ at: new Date(ms()).toISOString(), speed: base.speed, replay: true, run: base.run, held: [...holds] }),
    from: () => from,
    /** Time stands still while anybody holds it: the feeder that isn't finished, a question to a person. */
    hold(who, on) {
      if (on === holds.has(who)) return;
      const t = ms(); if (on) holds.add(who); else holds.delete(who);
      base = { ...base, at: t, real: performance.now() };
    },
    /** Where the data ends: the clock waits there. */
    endAt(x) { last = x && Date.parse(x); },
    ended: () => last !== null && ms() >= last,
    /** What a change would lead to, or a ClockError. Nothing changes yet. */
    plan({ at: to, speed: s = base.speed, fresh = false } = {}) {
      if (!SPEEDS.includes(s)) throw new ClockError(`The speed is one of ${SPEEDS.join(", ")}.`);
      const now = ms(), t = to === undefined ? now : Date.parse(to); // looked at once: at speed 600 two looks 2 ms apart are more than a second apart, and that would pass for a jump back
      if (!Number.isFinite(t)) throw new ClockError("The time looks like 2026-07-14T09:12:00Z.");
      return { at: new Date(t).toISOString(), speed: s, run: fresh || t < now - 1000 ? base.run + 1 : base.run, jumped: fresh || (to !== undefined && Math.abs(t - now) > 1000) };
    },
    set({ at: to, speed: s, run, from: f }) { if (f !== undefined) from = Date.parse(f); base = { at: Date.parse(to), real: performance.now(), speed: s, run }; },
  };
}
