// The fast lane in the whole engine, with the log on disk and the stand-in model (CONTRACT.md, 53 and 55).
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { loadavg, tmpdir } from "node:os";
import { join } from "node:path";
import { start } from "../engine.mjs";
import { within } from "../../gate/test/within.mjs";
import { pick } from "./port.mjs";

const load = () => `load ${loadavg()[0].toFixed(0)}`; // a limit missed above 30 is measured once more below 20 before it counts as a fault
const HOME = "Zemebodor/Belepim/Belozu", ABOUT = /-about-health$/;
async function flooded(t) {
  process.env.ENGINE_THINK = "stand-in"; const state = mkdtempSync(join(tmpdir(), "engine-lane-")), port = await pick(), BASE = `http://127.0.0.1:${port}`, e = await start({ port, state, say() {} }); t.after(async () => { await e.stop(); rmSync(state, { recursive: true, force: true }); });
  const post = async (path, body, cookie) => fetch(BASE + path, { method: "POST", headers: { origin: BASE, "content-type": "application/json", connection: "close", ...(cookie && { cookie }) }, body: JSON.stringify(body) });
  const cookie = async (person) => (await post("/api/sign-in", { person })).headers.get("set-cookie").split(";")[0]; assert.equal((await post("/api/mode", { mode: "normal" }, await cookie("national"))).status, 200); const boss = await cookie("supervisor-3");
  for (let i = 0; i < 300; i++) { if (i < 150 && i % 10 === 0) await new Promise(setImmediate); // the first 140 come in tens, so the engine gets its turns; the rest come at once, so that there is a queue on a fast machine as well
    e.core.append({ type: "stock.reported_out", source: "test", key: `flood${i}`, stand_in: true, trust: "untrusted", actor: { kind: "person", id: `p${i}`, role: "supervisor" }, place: HOME, campaign: "SMC 2026", data: { text: "SPAQ is finished here", channel: "sms" } }); }
  let sentAt; // measured from here, so the time until the engine confirms counts too
  const send = async (text) => { sentAt = Date.now(); const r = await post("/api/capture", { channel: "sms", place: HOME, text, key: text }, boss); assert.equal(r.status, 202); return e.core.get((await r.json()).event.id); };
  /** Milliseconds from sending the report until something in the log fits. */
  const until = async (report, fits, most) => { for (;;) { const x = e.core.read({ after: report.seq, limit: 5000 }).find(fits); if (x) return Date.parse(x.recorded_at) - sentAt; assert.ok(Date.now() - sentAt < most, `nothing after ${most} ms`); await new Promise((r) => setTimeout(r, 20)); } };
  return { e, send, until, behind: () => e.core.subscriptions.state().find((s) => s.name === "gate").behind };
}
test("300 reports wait: one with a word of the health list has its message on the way within 2 seconds", { timeout: 300_000 }, (t) => within(2000, t, async ({ after, start }) => {
  const { e, send, until, behind } = await flooded({ after }), waiting = behind(), stop = start(), report = await send("a boy has fever and is vomiting"); await until(report, (x) => x.type === "action.started" && x.chain === report.id && ABOUT.test(x.data.rule), 60_000); stop();
  t.diagnostic(`${waiting} events were waiting`); assert.ok(waiting > 100, "there really was a queue");
  await new Promise((r) => setTimeout(r, 1500)); assert.equal(e.core.read({ chain: report.id, type: "action.started", limit: 100 }).filter((x) => ABOUT.test(x.data.rule)).length, 1, "once, although both lines see the report");
}));
// Neither goes to the model (CONTRACT.md, 66). The first says "may be about somebody's health", the second "Nobody has checked this message."
for (const [kind, text, health] of [["a clear sign, without a word of the list,", "a boy has a cough", true], ["a doubtful text", "The goats ate our lists", false]]) test(`300 reports wait: one with ${kind} reaches somebody within 10 seconds`, async (t) => {
  const { send, until, behind } = await flooded(t), waiting = behind(), report = await send(text);
  const ms = await until(report, (x) => ((x.type === "agent.answered" || x.type === "agent.failed") && x.data.for === report.id && ABOUT.test(x.data.rule)) || (x.chain === report.id && x.type === "action.proposed" && x.data.health), 30_000), told = await until(report, (x) => x.chains.includes(report.id) && x.type === "action.started" && x.data.action === "message.staff" && (health ? /may be about somebody's health/ : /Nobody has checked this message\. Please read it/).test(x.data.text), 30_000);
  t.diagnostic(`outcome after ${ms} ms, somebody told after ${told} ms, ${waiting} events were waiting, ${load()}`); assert.ok(waiting > 100); assert.ok(ms <= 10_000, `${ms} ms, ${load()}`); assert.ok(told <= 10_000, `${text}: ${told} ms, ${load()}`);
});
