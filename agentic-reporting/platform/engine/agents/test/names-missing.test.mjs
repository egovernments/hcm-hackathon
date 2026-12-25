// Without the list of names nothing that somebody wrote goes to a model (CONTRACT.md 12.67), and the officer still gets the message. A file of its own: names.mjs keeps a list once it has one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCore } from "../../core/api.mjs";
import { world } from "../../gate/test/world.mjs";
import { namesReady } from "../../../../services/share/names.mjs";
import { makeAgents } from "../agents.mjs";
import { loadAgents } from "../load.mjs";
import { standIn } from "../standin.mjs";
import { makeThink } from "../think.mjs";

const TEXT = "SPAQ is finished in Belozu", person = { source: "capture", trust: "untrusted", actor: { kind: "person", id: "supervisor", role: "supervisor" } };
/** One report, played to its end -> how many questions held its words, why they were kept back, and what went to the officer. */
async function play() {
  const core = createCore({ at: "2026-07-14T09:00:00Z", say() {} }), asked = [];
  const provider = { name: "scripted", paid: true, budgetElsewhere: true, async ask(q) { asked.push(q.content); return { json: q.purpose === "judge" ? { answer: /somebody's health/.test(q.content.split("\n")[0]) ? "no" : "yes" } : (await standIn().ask(q)).json, use: { tokens_in: 1, tokens_out: 1, usd: 0 } }; } };
  const all = makeAgents({ core, agents: loadAgents(), think: makeThink({ provider, spend: null, mode: () => "normal" }) }), w = world({ core, handle: all.handle, judge: all.judge, agents: all.agents() });
  w.balance(12); w.add("report.received", { channel: "sms", text: TEXT }, person); await w.rest();
  const log = core.read({ limit: 5000 });
  return { asked: asked.filter((q) => q.includes(TEXT)).length, kept: log.filter((e) => e.type === "agent.failed" && e.data.result === "kept_from_model").map((e) => e.data.sign), sent: w.sent.map((m) => m.body) };
}
test("folder missing, file broken, list empty: no words reach the model, and somebody is told; once the list is there it works again", async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "names-missing-"))), list = join(dir, "list"), file = join(list, "A.json"); assert.ok(dir.startsWith(realpathSync(tmpdir()))); t.after(() => rmSync(dir, { recursive: true, force: true }));
  process.env.NAMES_LIST = list; const states = [["folder missing", () => {}], ["folder empty", () => mkdirSync(list)], ["file broken", () => writeFileSync(file, '{"people": [{"name": "Ami')], ["list empty", () => writeFileSync(file, '{"people": []}')]];
  for (const [what, make] of states) {
    make(); assert.equal(namesReady(), false, what); const r = await play();
    assert.equal(r.asked, 0, what); assert.ok(r.kept.length && r.kept.every((s) => s === "doubtful"), what); assert.ok(r.sent.some((s) => /Nobody has checked this message/.test(s)), `${what}: ${r.sent.join(" | ")}`);
  }
  writeFileSync(file, '{"people": [{"name": "Aminata"}]}'); assert.equal(namesReady(), true); const r = await play(); assert.ok(r.asked > 0); assert.deepEqual(r.kept, []);
});
