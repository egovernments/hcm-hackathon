// Brings the prepared file into the log as campaign time passes, and one clock.hour for each campaign hour.
// Where it is stands in the log itself: the last line it wrote in this run. Each line has a fixed key, so a repeated one adds nothing.
const HOUR = 3600_000, SYSTEM = { kind: "system", id: "feeder" };

export function makeFeeder(core, feed, { batch = 400, atMost = 40, say = console.error } = {}) {
  let run = null, line = 0, hour = 0, problem = null, lastAt = null;
  const begin = Math.floor(Date.parse(feed.from) / HOUR) * HOUR, end = Date.parse(feed.to);
  const lastKey = (source, prefix) => core.read({ run: core.now().run, latest: true, limit: 5000, type: prefix === "hour" ? ["clock.hour"] : feed.provides }).find((e) => e.source === source)?.key ?? null;
  const keyOf = (n) => `feed:${feed.id}:${n}`;

  function find() {
    run = core.now().run;
    const fed = lastKey("feeder", "feed"), hourly = lastKey("core", "hour");
    if (fed && !fed.startsWith(`feed:${feed.id}:`)) throw Object.assign(new Error("The feed file is not the one this run began with."), { code: "OTHER_FEED" });
    line = fed ? Number(fed.split(":")[2]) + 1 : 0;
    hour = hourly ? Date.parse(hourly.slice(`hour:${run}:`.length)) + HOUR : begin;
  }
  const due = (now) => (line < feed.events.length && feed.events[line].ms <= now) || (hour <= now && hour <= end);
  function one(now) {
    const e = feed.events[line], caught = (ms) => ms <= core.clock.from() ? { catch_up: true } : {};
    if (e && e.ms <= now && e.ms <= hour) {
      core.append({ type: e.type, at: e.at, source: "feeder", key: keyOf(line), stand_in: e.stand_in, trust: "trusted", actor: SYSTEM, place: e.place, campaign: feed.campaign, data: { ...e.data, ...caught(e.ms) } });
      return () => { line++; };
    }
    const at = new Date(hour).toISOString();
    core.append({ type: "clock.hour", at, source: "core", key: `hour:${run}:${at}`, stand_in: true, trust: "trusted", actor: { kind: "system", id: "core" }, campaign: feed.campaign, data: { ...caught(hour) } });
    return () => { hour += HOUR; };
  }
  /** Writes what is due, at most one batch and about `atMost` ms, so that others get their turn. While more is due, campaign time waits. */
  function tick() {
    try {
      if (run !== core.now().run) find();
      const now = core.clock.ms(), was = { line, hour }, until = performance.now() + atMost;
      try { core.log.transaction(() => { for (let n = 0; n < batch && due(now) && performance.now() < until; n++) one(now)(); }); } catch (e) { ({ line, hour } = was); throw e; }
      problem = null; lastAt = new Date().toISOString();
      core.clock.hold("feeder", due(now));
    } catch (e) {
      if (!problem) say(`feeder: ${e.message}`);
      problem = e.code ?? "error"; core.clock.hold("feeder", true);
    }
  }
  return { feed, tick, state: () => ({ ok: !problem, code: problem, last_at: lastAt, catching_up: core.clock.now().held.includes("feeder") }) };
}
