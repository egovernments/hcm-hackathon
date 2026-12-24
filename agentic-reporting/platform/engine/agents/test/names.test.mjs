// Names of people we know don't go to a model (CONTRACT.md, 67). Here the health check lets everything through, so this holds by itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCore } from "../../core/api.mjs";
import { start } from "../../core/engine.mjs";
import { signedIn } from "../../core/people.mjs";
import { pick } from "../../core/test/port.mjs";
import { world } from "../../gate/test/world.mjs";
import { learnName } from "../../../../services/share/names.mjs";
import { makeAgents } from "../agents.mjs";
import { loadAgents } from "../load.mjs";
import { OUTSIDE_MAX, outsideText } from "../prompt.mjs";
import { standIn } from "../standin.mjs";
import { makeThink } from "../think.mjs";

for (const n of ["Aminata", "Musa"]) learnName(n);
const PLACE = "Zemebodor/Belepim/Belozu", person = { source: "capture", trust: "untrusted", actor: { kind: "person", id: "supervisor", role: "supervisor" } };
test("every question to the model holds [name] instead of the name; the place and the log keep the full wording", async () => {
  const core = createCore({ at: "2026-07-14T09:00:00Z", say() {} }), asked = [];
  const provider = { name: "scripted", paid: true, budgetElsewhere: true, async ask(q) { asked.push(JSON.stringify([q.system, q.content])); return { json: q.purpose === "judge" ? { answer: /somebody's health/.test(q.content.split("\n")[0]) ? "no" : "yes" } : (await standIn().ask(q)).json, use: { tokens_in: 1, tokens_out: 1, usd: 0 } }; } };
  const all = makeAgents({ core, agents: loadAgents(), check: () => "ordinary", think: makeThink({ provider, spend: null, mode: () => "normal" }) }), w = world({ core, handle: all.handle, judge: all.judge, agents: all.agents() });
  const text = "This is Aminata. SPAQ is finished in Belozu, tell MUSA"; w.balance(12); const report = w.add("report.received", { channel: "sms", text }, person); await w.rest();
  assert.ok(asked.length >= 2); for (const q of asked) { assert.doesNotMatch(q, /aminata|musa/i); assert.match(q, /This is \[name\]\. SPAQ is finished in Belozu, tell \[name\]/); }
  assert.equal(core.get(report.id).data.text, text); assert.equal(w.request()?.action.id, "stock.request");
});
test("a name is taken out before the text is cut, in every field, and a place keeps its name", () => {
  assert.doesNotMatch(outsideText({ text: `${"a".repeat(OUTSIDE_MAX - 4)} Aminata` }), /Ami/);
  assert.equal(outsideText({ text: "x", note: "from Musa" }), 'x {"note":"from [name]"}');
  learnName("Belozu Kane"); assert.equal(outsideText({ text: "Kane is in Belozu" }, { places: [PLACE] }), "[name] is in Belozu");
});
test("whoever signs in is known from then on", () => {
  assert.equal(outsideText({ text: "ask Xolani" }), "ask Xolani", "a name in no list stays: the limit we say openly");
  signedIn({ tenant: "HCMDEMO", sub: "s1", username: "x1", name: "Xolani Dube", roles: ["supervisor"], areas: ["Zemebodor/Belepim/Belozu"], campaigns: ["*"] });
  assert.equal(outsideText({ text: "ask Xolani" }), "ask [name]");
});
test("the name of whoever signed in is in no log, no file, not in /health and in nothing the engine prints", async (t) => {
  const state = realpathSync(mkdtempSync(join(tmpdir(), "engine-names-"))), port = await pick(), said = [], real = { log: console.log, error: console.error }; assert.ok(state.startsWith(realpathSync(tmpdir())));
  for (const k of ["log", "error"]) console[k] = (...a) => { said.push(a.join(" ")); };
  try {
    const e = await start({ port, state, say: (x) => said.push(String(x)) }); t.after(() => rmSync(state, { recursive: true, force: true }));
    try {
      signedIn({ tenant: "HCMDEMO", sub: "s2", username: "x2", name: "Yolisa Quabena", roles: ["supervisor"], areas: ["Zemebodor/Belepim/Belozu"], campaigns: ["*"] }); assert.equal(outsideText({ text: "ask Yolisa" }), "ask [name]");
      assert.throws(() => signedIn({ tenant: "OTHER", sub: "s2", username: "x2", name: "Yolisa Quabena" }), (x) => !/Yolisa|Quabena/.test(x.message));
      e.core.append({ type: "report.received", source: "test", key: "n1", stand_in: true, trust: "untrusted", actor: { kind: "person", id: "x2", role: "supervisor" }, place: PLACE, campaign: "SMC 2026", data: { text: "SPAQ is finished here", channel: "sms" } }); await new Promise((r) => setTimeout(r, 500));
      said.push(await (await fetch(`http://127.0.0.1:${port}/health`)).text(), JSON.stringify(e.core.read({ limit: 5000 })));
    } finally { await e.stop(); }
    for (const f of readdirSync(state, { recursive: true }).map((x) => join(state, x)).filter((x) => statSync(x).isFile())) said.push(readFileSync(f).toString("latin1"));
  } finally { Object.assign(console, real); }
  assert.ok(said.join("").includes("SPAQ is finished here"), "the log was looked at"); assert.doesNotMatch(said.join("\n"), /Yolisa|Quabena/i);
});
test("a known name in \"This is …\" no longer keeps a shortage from its request; illness beside it still does", async () => {
  for (const [text, goes] of [["This is Musa from Belozu, SPAQ is finished", true], ["This is Musa, he has collapsed", false], ["Musa is not here any more. SPAQ is finished", false], ["This is Ibrahim, SPAQ is finished", false]]) {
    const core = createCore({ at: "2026-07-14T09:00:00Z", say() {} }), asked = [];
    const provider = { name: "scripted", paid: true, budgetElsewhere: true, async ask(q) { asked.push(q.content); return { json: q.purpose === "judge" ? { answer: /somebody's health/.test(q.content.split("\n")[0]) ? "no" : "yes" } : (await standIn().ask(q)).json, use: { tokens_in: 1, tokens_out: 1, usd: 0 } }; } };
    const all = makeAgents({ core, agents: loadAgents(), think: makeThink({ provider, spend: null, mode: () => "normal" }) }), w = world({ core, handle: all.handle, judge: all.judge, agents: all.agents() });
    w.balance(12); w.add("report.received", { channel: "sms", text }, person); await w.rest();
    assert.equal(asked.length > 0, goes, text); assert.ok(asked.every((q) => !/Musa/.test(q)), text); assert.equal(Boolean(w.request()), goes, text); assert.ok(w.sent.length > 0, text);
  }
});
