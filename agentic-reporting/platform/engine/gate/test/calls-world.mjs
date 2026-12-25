// The whole engine for calls without a server and a page: the real log, gate, call line and agents (their stand-in model). `act` does what the call page would do.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as core from "../../core/api.mjs";
import { makeCalls } from "../../core/calls.mjs";
import * as agents from "../../agents/api.mjs";
import * as gate from "../api.mjs";
import { wantsFirst } from "../api.mjs";
import { BELOZU, PLACES, START, TRIAVIZU, people } from "./world.mjs";

export const DISTRICT = "Zemebodor/Belepim", SHORT = "We ran out of SPAQ", officer = { ...people.district, role: "district", place: DISTRICT };
export async function engine(t, { env = {}, on = true, think = "stand-in", mode = "normal" } = {}) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const c = core.use(core.createCore({ at: START, say() {}, pauses: [1] })), state = mkdtempSync(join(tmpdir(), "gate-state-"));
  Object.assign(c.parts, { gate, agents, calls: on ? makeCalls(c) : undefined });
  await agents.start({ mode: () => gate.mode().mode, env: { ENGINE_THINK: think } });
  const begin = () => gate.start({ env: { ENGINE_STATE: state, ...env }, places: PLACES });
  begin(); gate.setMode(mode, people.national);
  c.subscribe("gate-first", gate.onFirst, { wants: wantsFirst }); c.subscribe("gate", gate.onEvent);
  let n = 0;
  const e = {
    c, begin,
    says: (caller, text, kind, more = {}) => core.append({ type: "report.received", source: "capture", key: `k${n++}`, stand_in: true, trust: "untrusted", actor: { kind: "person", id: caller, role: "supervisor" }, place: BELOZU, campaign: "SMC 2026", data: { text, channel: "call", confirmed: true, kind, ...more.data }, ...more.event }),
    async rest() { for (let before = -1; before !== c.log.last().seq;) { before = c.log.last().seq; await c.subscriptions.idle(20_000); await gate.idle(); gate.tick(); c.parts.calls?.tick(); await gate.idle(); } },
    async wait(seconds) { t.mock.timers.setTime(Date.now() + seconds * 1000); await e.rest(); },
    calls: () => core.read({ type: "call.collected" }), of: (action, type) => core.read({ type, limit: 5000 }).filter((x) => x.data.action === action),
    ringing: () => c.parts.calls.list(officer).calls, act: (id, b) => c.parts.calls.act(officer, id, b),
    async two() { e.says("anna", SHORT, "shortage"); e.says("ben", "The families here refuse", "refusal", { event: { place: TRIAVIZU } }); await e.rest(); },
  };
  t.after(() => { c.close(); agents.stop(); });
  return e;
}
