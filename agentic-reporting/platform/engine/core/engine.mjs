// Start-up, the regular ticks and the end. index.mjs calls start() with the settings from outside.
import { existsSync, mkdirSync, readFileSync, statfsSync } from "node:fs";
import { join } from "node:path";
import * as api from "./api.mjs";
import { callsOn, makeCalls } from "./calls.mjs";
import { makeFeeder } from "./feed/feeder.mjs";
import { loadFeed } from "./feed/file.mjs";
import { makeServer } from "./http/server.mjs";
import { isPublic, makeSession } from "./http/session.mjs";
import { lock } from "./lock.mjs";
import { namesMissing } from "./people.mjs";
import { watchRules } from "./rules.mjs";
import { makeWaits } from "./waits.mjs";

const HOME = join(import.meta.dirname, ".."), MIN_FREE = 500 * 1024 * 1024;
const TEST_SETTINGS = ["ENGINE_ASK_EXPIRES_SECONDS", "ENGINE_CONNECTOR_DELAY_MS"];
/** A part another owner writes. Not there: null. There but broken: the engine doesn't start. */
const part = async (path) => existsSync(join(HOME, path)) ? import(join(HOME, path)) : null;
/** The commit of a fixed release, if a file release.json names one; otherwise nothing. */
const release = () => { try { return JSON.parse(readFileSync(join(HOME, "release.json"), "utf8")); } catch { return {}; } };
const free = (dir) => { const s = statfsSync(dir); return s.bavail * s.bsize; };

export async function start({ host = "127.0.0.1", port = 8580, state = join(HOME, "state"), feedFile, scenario, at = "2026-07-14T06:00:00Z", speed = 1, pause = true, signIn = "demo", signInUrl, signInPort, signInClient, publicHosts = [], freeSpace = free, onNewRules = null, say = console.log } = {}) {
  const open = publicHosts.filter(isPublic); if (open.length) throw new Error(`The private entrance, with the made-up people, can't have a public name: ${open.join(", ")}. A public name belongs into ENGINE_SIGNIN_URL.`);
  mkdirSync(state, { recursive: true, mode: 0o700 });
  const unlock = lock(join(state, "engine.lock"));
  const feed = loadFeed(feedFile ?? join(HOME, "core/feed/sample.jsonl"), scenario); // the small invented sample, unless told otherwise
  const core = api.use(api.createCore({ file: join(state, "log.db"), keyFile: join(state, "page.key"), at: at > feed.from && at < feed.to ? at : feed.from, speed }));
  const system = { kind: "system", id: "core" }, tell = (type, key, data) => core.append({ type, source: "core", key, stand_in: false, trust: "trusted", actor: system, data });
  const timers = []; let stopping = false, room = true, gateStopped = false;
  const every = (ms, work) => timers.push(setInterval(() => { if (!stopping) work(); }, ms));
  const guarded = (name, work) => { try { return work(); } catch (e) { if (core.ticks[`${name}_error`] !== e.message) say(`${name}: ${e.message}`); core.ticks[`${name}_error`] = e.message; } };

  // 1. The log and the clock, as they were.
  const whole = core.trustworthy(); if (!whole.ok) say(whole.reason);
  core.clock.endAt(feed.to);
  guarded("start", () => { core.begin(); tell("engine.started", `started:${Date.now()}:${process.pid}`, { feed: feed.id }); });
  // 2. The prepared data up to now. Another file than before means another run: two files never mix.
  const feeder = core.parts.feeder = makeFeeder(core, feed, { say });
  feeder.tick();
  if (feeder.state().code === "OTHER_FEED") { say("The prepared data has changed, so a new run begins."); core.setClock({ fresh: true }); }
  while (feeder.state().ok && feeder.state().catching_up) { feeder.tick(); await new Promise(setImmediate); }
  // 3. The other parts. The gate settles what was open when the engine ended.
  const gate = core.parts.gate = await part("gate/api.mjs"), agents = core.parts.agents = await part("agents/api.mjs");
  if (!gate) say("There is no gate yet: nothing is decided or done.");
  if (callsOn()) core.parts.calls = makeCalls(core); // before the gate starts: it asks for the line
  await agents?.start?.({ mode: () => core.modeOf().value ?? "stopped" });
  await gate?.start({ places: feed.places, timeZone: feed.time_zone, targets: feed.targets, env: { ...process.env, ENGINE_STATE: state } });
  function checkGround() {
    try { room = freeSpace(state) >= MIN_FREE; } catch { room = false; }
    core.trouble = room ? null : "Less than 500 MB are free, so nothing can safely be stored.";
    const { ok, reason } = core.trustworthy();
    if (!ok && !gateStopped) { say(reason); gate?.stop(reason); } // it stays stopped until a person sets a mode again
    gateStopped = !ok;
  }
  guarded("ground", checkGround);
  if (gate) core.subscribe("gate", gate.onEvent);
  // Reports by people in a line of their own, so that a child in danger never waits behind records or behind an event that is being tried again (CONTRACT.md, 53). The gate says which they are, whatever their type (58).
  if (gate?.onFirst) core.subscribe("gate-first", gate.onFirst, { wants: gate.wantsFirst });

  // 4. What happens again and again.
  const waits = makeWaits(core, { pause });
  let more = false; // while it is behind, the feeder goes on at once, and the others take turns with it
  const feedOn = () => { more = false; if (stopping) return; feeder.tick(); if (feeder.state().ok && feeder.state().catching_up) { more = true; setImmediate(feedOn); } };
  every(100, () => { if (!more) feedOn(); guarded("waits", waits.tick); });
  let ticking = false;
  every(1000, async () => {
    guarded("ground", checkGround);
    if (!gate?.tick || ticking) return;
    ticking = true;
    try { await gate.tick(); core.ticks.gate_at = new Date().toISOString(); core.ticks.gate_error = null; } catch (e) { if (core.ticks.gate_error !== e.message) say(`gate: ${e.message}`); core.ticks.gate_error = e.message; } finally { ticking = false; }
  });
  if (core.parts.calls) every(1000, () => guarded("calls", core.parts.calls.tick));
  every(30_000, () => guarded("heartbeat", () => tell("engine.heartbeat", `beat:${Date.now()}`, { parts: Object.fromEntries(core.partsOf().map((p) => [p.part, p.state])) })));

  const rules = watchRules({ restart: onNewRules, say }); await rules.look();
  every(2000, () => rules.look().catch((e) => say(`rules: ${e.message}`)));

  // 5. Only now does anybody get an answer.
  const places = () => feed.places, session = await makeSession({ mode: signIn, seal: core.seal, places, url: signInUrl, client: signInClient });
  const { current } = await import("../../../services/share/rules.mjs"), labels = { warehouse: "Warehouse keeper" };
  const roleLabel = (role) => role ? current().data.roles[role]?.label ?? labels[role] ?? role : null;
  const { commit = null, shared = null } = release(); // read once: it is the code that runs, whatever happens to the folder later
  let closed = null; // why the second entrance isn't open
  const health = () => { const log = core.trustworthy(), test = TEST_SETTINGS.filter((k) => process.env[k]); const reason = log.reason ?? rules.problem() ?? (core.policyProblem() ? "The access policy can't be used, so everything is refused." : null) ?? (core.stoppedByItself() ? `The engine stopped itself and does nothing until a person sets its mode again. ${core.stoppedByItself()}` : null) ?? closed; return { engine: "hack-engine", commit, ok: !reason, mode: core.modeOf().value ?? "stopped", ...(reason && { reason }), ...(rules.stale() && { restart_needed: true }), ...(shared && { shared }), ...(rules.behind().length && { behind: rules.behind() }), ...(namesMissing() && { without_model: namesMissing() }), ...(test.length ? { test_settings: test } : {}) }; };
  const web = makeServer(core, { session, hosts: new Set([`${host}:${port}`, `localhost:${port}`, `127.0.0.1:${port}`, ...publicHosts].map((h) => h.toLowerCase())), pages: join(HOME, "ui/public"), shared: join(HOME, "../../ui/shared"), health, places, roleLabel, mayStore: () => room });
  // A second entrance for the public address: the same engine, but only Keycloak's sign-in, whatever the first entrance takes.
  const webs = [[web, port]];
  // If its settings are wrong it stays closed and /health says why; the private entrance goes on.
  const second = signInPort ? await makeSession({ mode: "token", places, url: signInUrl, client: signInClient }).catch((e) => { closed = e.message; say(closed); return null; }) : null;
  if (second) webs.push([makeServer(core, { session: second, hosts: new Set([new URL(signInUrl).host.toLowerCase()]), pages: join(HOME, "ui/public"), shared: join(HOME, "../../ui/shared"), health, places, roleLabel, mayStore: () => room }), signInPort]);
  const engine = {
    core,
    async stop() { if (stopping) return; stopping = true; timers.forEach(clearInterval); for (const [w] of webs) w.close();
      await agents?.stop?.(); await Promise.race([gate?.idle?.(), new Promise((r) => setTimeout(r, 3000).unref())]); // what is with a connector may still finish
      core.close(); unlock(); },
  };
  try { for (const [w, at] of webs) await new Promise((ok, fail) => { w.server.once("error", fail); w.server.listen(at, host, ok); }); } catch (e) { await engine.stop(); throw e; }
  say(`engine on http://${host}:${port}, replay of ${feed.campaign}, ${core.now().at}, speed ${core.now().speed}`);
  if (second) say(`sign-in with Keycloak on http://${host}:${signInPort}, opened as ${signInUrl}`);
  return engine;
}
