// A small world for the tests: Core's real log in memory, the made-up people, agents with fixed answers, and an outbox that survives a "crash".
import "../../../../services/share/test/people-list.mjs"; // a made-up list of names
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCore } from "../../core/core.mjs";
import { textProblems } from "../../agents/check.mjs";
import { render } from "../../agents/patterns.mjs";
import { createGate } from "../gate.mjs";
import { isWritten } from "../rules.mjs";

export const BELOZU = "Zemebodor/Belepim/Belozu", TRIAVIZU = "Zemebodor/Belepim/Triavizu", PLUARAMBO = "Zemebodor/Kelodor/Pluarambo";
export const PLACES = ["Zemebodor", "Zemebodor/Belepim", BELOZU, TRIAVIZU, "Zemebodor/Kelodor", PLUARAMBO, "Kelerizu", "Kelerizu/Novadri", "Kelerizu/Novadri/Sarimbo"];
export const START = "2026-07-14T09:00:00.000Z";
const claims = (id, role, area) => ({ id, claims: { tenant: "HCMDEMO", preferred_username: id, realm_access: { roles: [role] }, areas: [area], campaigns: ["*"] } });
export const people = {
  national: claims("national", "national", "*"), state: claims("state", "state", "Zemebodor"), district: claims("district", "district", "Zemebodor/Belepim"),
  other: claims("district-2", "district", "Zemebodor/Kelodor"), supervisor: claims("supervisor", "supervisor", BELOZU), partner: claims("partner", "partner", "Zemebodor"),
};
const boss = { role: "district", place: "Zemebodor/Belepim" };
export const stockAgent = { id: "stock-belepim", kind: "stock", name: "Stock agent, Belepim", ...boss, reports_to: boss, may: { "message.staff": "act", "stock.request": "ask", "followup.set": "act" }, facts: ["stock.balance", "stock.last_received"] };
export const coordinator = { id: "coordinator-belepim", kind: "coordinator", name: "Coordinator, Belepim", ...boss, reports_to: boss, may: { "message.staff": "act" }, facts: [] };
const FACTS = { stock: ["stock.last_received"], coordinator: [], data: ["sync.last_up"], safety: ["side_effects.today"], coverage: ["refusals.today"] };
export const helper = (kind, place) => { const boss = { role: "district", place }; return { id: `${kind}-${place.split("/").at(-1).toLowerCase()}`, kind, name: `${kind} agent`, ...boss, reports_to: boss, may: { "message.staff": "act", "task.create": "act" }, facts: FACTS[kind] }; };
/** The gate's own rules need every kind of agent. Those a test doesn't name work in a district far away. */
const everyKind = (agents) => [...agents, ...Object.keys(FACTS).filter((k) => !agents.some((a) => a.kind === k)).map((k) => helper(k, "Kelerizu/Novadri"))];
export const goodAnswer = { finding: "Little is left.", reason: "The records say so.", facts_used: ["stock.balance"], proposals: [
  { action: "message.staff", role: "district", place: BELOZU, pattern: "stock-out-low", text: "Not used: the gate writes this message itself." },
  { action: "stock.request", role: "warehouse", place: BELOZU, text: "Please send stock to Belozu. 12 doses are left there." },
  { action: "followup.set", role: "district", place: BELOZU, pattern: "stock-look-again", text: "Not used either." }] };

/** o.core and o.sent let a second gate go on with the same log and the same outside world. */
export function world(o = {}) {
  const core = o.core ?? createCore({ at: START, say() {}, pauses: [5, 5, 5, 5] });
  const sent = o.sent ?? [], time = o.time ?? { offset: 0 };
  const send = (name) => ({ stand_in: true, async send(m) { sent.push({ connector: name, ...m }); return o.send ? o.send(m, name) : { ok: true, id: "x" }; } });
  const agents = { agents: () => (o.rules ? (o.agents ?? [stockAgent, coordinator]) : everyKind(o.agents ?? [stockAgent, coordinator])), handle: o.handle ?? (async () => goodAnswer), judge: o.judge ?? (async (question) => (/health/.test(question) ? "no" : "yes")), textProblems, render };
  const gate = createGate({ core: o.guard?.(core) ?? core, agents, places: PLACES, targets: o.targets, rulesDir: o.rulesDir ?? (o.rules ? rulesDir(o.rules) : undefined), connectors: o.connectors ?? Object.fromEntries(["sms", "whatsapp", "call", "email", "hcm"].map((n) => [n, send(n)])),
    realNow: () => Date.now() + time.offset, say: o.say ?? (() => {}), email: o.email, sendLimitMs: o.sendLimitMs, agentLimitMs: o.agentLimitMs, policyFile: o.policyFile, directoryFile: o.directoryFile, actionsFile: o.actionsFile });
  let n = 0;
  const w = {
    core, gate, sent, time,
    all: (type) => core.read({ type, limit: 5000 }),
    of: (action, type) => core.read({ type, limit: 5000 }).filter((e) => e.data.action === action),
    add: (type, data = {}, more = {}) => core.append({ type, source: "test", key: `t${core.log.last()?.seq ?? 0}-${n++}`, stand_in: true, trust: "trusted", actor: { kind: "system", id: "feeder" }, place: BELOZU, campaign: "SMC 2026", data, ...more }),
    says: (text, more = {}) => w.add("stock.reported_out", { text }, { trust: "untrusted", actor: { kind: "person", id: "supervisor", role: "supervisor" }, ...more }),
    balance: (value, more) => w.add("stock.level", { value, unit: "doses" }, more),
    async rest(ms) { for (let i = 0; i < 30; i++) { const before = core.log.last()?.seq; await core.subscriptions.idle(ms); await gate.idle(); if (core.log.last()?.seq === before) return; } throw new Error("doesn't come to rest"); },
    async later(hours) { core.setClock({ at: new Date(Date.parse(core.now().at) + hours * 3600_000).toISOString() }); gate.tick(); await w.rest(); },
    realLater(minutes) { time.offset += minutes * 60_000; gate.tick(); },
    request: (who = people.district) => gate.waiting(who).items[0],
    yes: (r, who = people.district, more = {}) => gate.answer({ asked: r.id, who, yes: true, contents_hash: r.contents_hash, ...more }),
  };
  gate.start();
  if (o.mode !== null) gate.setMode(o.mode ?? "normal", people.national);
  if (o.first !== false) core.subscribe("gate-first", gate.onFirst, { wants: isWritten });
  core.subscribe("gate", gate.onEvent);
  return w;
}
export function rulesDir(yaml) { const d = mkdtempSync(join(tmpdir(), "gate-rules-")); writeFileSync(join(d, "r.yaml"), yaml); return d; }
/** Up to the request that waits for a yes. */
export async function asked(o) { const w = world(o); w.balance(12); w.says("We ran out of SPAQ"); await w.rest(); return w; }
/** The stock rules with a check, for the tests of what happens when the figures change. */
export const CHECKED = readFileSync(join(import.meta.dirname, "../rules/stock-out.yaml"), "utf8").replace("when: { type: stock.reported_out }", 'when: { type: stock.reported_out }\n  check: [{ fact: stock.balance, for: event.place, is: "<", value: 50 }]');
