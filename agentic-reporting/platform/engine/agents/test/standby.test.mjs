// What happens when the real model gives no answer: the prepared one for a sentence it surely knows, nothing for all others.
import "../../../../services/share/test/people-list.mjs"; // a made-up list of names
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCore } from "../../core/api.mjs";
import { makeAgents } from "../agents.mjs";
import { loadAgents } from "../load.mjs";
import { AgentProblem } from "../problem.mjs";
import { handlePrompt, withoutContacts } from "../prompt.mjs";
import { KNOWN, makeStandBy } from "../standby.mjs";
import { scripted, standIn } from "../standin.mjs";
import { makeThink } from "../think.mjs";

const PLACE = "Zemebodor/Belepim/Belozu", HEALTH = "Is this about somebody's health?", SHORTAGE = "Does it report a shortage today?";
const rule = { id: "message-about-stock", title: "A message says that a medicine ran out", handle: "stock", actions: [{ do: "message.staff", to: "agent.reports_to", level: "act" }, { do: "stock.request", to: "role.warehouse", level: "ask" }] };
const facts = { "stock.balance": { value: 12, unit: "doses", as_of: "2026-07-14T08:00:00Z" } };
/** A real model as far as the agents can tell, but every answer comes from here. */
function set(provider, more = {}) {
  const core = createCore({ at: "2026-07-14T09:00:00Z" }), free = { reserve: () => ({ settle() {}, usd: 0 }), spent: () => 0, close() {} };
  const all = makeAgents({ core, check: () => "ordinary", agents: loadAgents(), standBy: makeStandBy(standIn()), think: makeThink({ provider: { ...provider, ask: (x) => provider.ask(x) }, mode: () => "normal", spend: free }), ...more });
  return { ...all, report: (text) => core.append({ type: "report.received", source: "test", key: text, stand_in: true, trust: "untrusted", actor: { kind: "person", id: "p_1" }, place: PLACE, data: { text, channel: "web" } }), of: (type) => core.read({ type }) };
}
const failing = (code) => scripted([new AgentProblem(code, "x")]);

test("every known sentence gets the right prepared answers: no illness, a shortage, a request", async () => {
  for (const text of KNOWN) for (const said of [text, ` ${text.toUpperCase()}. `]) {
    const t = set(failing("refused")), e = t.report(said);
    assert.equal(await t.judge(HEALTH, e, facts, { rule: { ...rule, id: "health" } }), "no");
    assert.equal(await t.judge(SHORTAGE, e, facts, { rule }), "yes");
    const a = await t.handle(e, rule, facts);
    assert.equal(a.failed, undefined); assert.ok(a.proposals.some((p) => p.action === "stock.request"));
  }
});
test("the story says that a prepared answer stands in, and why", async () => {
  for (const [code, why] of [["budget", /budget for the AI model is used up/], ["slow", /took too long/], ["key", /could not be reached/], ["refused", /declined/]]) {
    const t = set(failing(code)), e = t.report(KNOWN[0]);
    await t.judge(SHORTAGE, e, facts, { rule }); await t.handle(e, rule, facts);
    const said = t.of("agent.answered"); assert.equal(said.length, 2, code);
    for (const x of said) { assert.equal(x.stand_in, true); assert.equal(x.data.prepared, code); assert.match(x.data.why, why); assert.match(x.data.why, /prepared answer stands in/); }
    assert.match(said[1].data.reason, why, "the page shows the reason of a proposal");
  }
});
test("any other message: nothing is prepared, a person hears that nobody could check it", async () => {
  for (const text of ["We have run out of medicine in Belozu.", "SPAQ is finished here and a child is ill", "SPAQ is not finished here", "Please count the packs"]) {
    const t = set(failing("slow")), e = t.report(text);
    assert.equal(await t.judge(HEALTH, e, facts, { rule }), "failed", text);
    const a = await t.handle(e, rule, facts);
    assert.equal(a.failed, "slow"); assert.equal(a.proposals[0].action, "message.staff");
    assert.equal(t.of("agent.answered").length, 0);
  }
});
test("a model that answers is left alone, and its answer isn't marked as prepared", async () => {
  const t = set(scripted([{ answer: "unsure" }]));
  assert.equal(await t.judge(SHORTAGE, t.report(KNOWN[0]), facts, { rule }), "unsure");
  assert.equal(t.of("agent.answered")[0].data.prepared, undefined);
});
test("a stopped engine stays stopped", async () => {
  const t = set(failing("stopped")); assert.equal(await t.judge(SHORTAGE, t.report(KNOWN[0]), facts, { rule }), "failed");
});
test("a slow model: the prepared answer comes before the gate gives up", async () => {
  const t = set(standIn("slow"), { patience: { judge: 60, handle: 60 } }), began = performance.now();
  assert.equal(await t.judge(HEALTH, t.report(KNOWN[0]), facts, { rule }), "no");
  assert.ok(performance.now() - began < 3000);
});
test("phone numbers and mail addresses don't go to the model; stock figures and dates do", () => {
  for (const n of ["0803 555 0142", "+234 803 555 0142", "08035550142", "0803-555-0142", "०८०३५५५०१४२"]) assert.equal(withoutContacts(`call ${n} please`), "call [phone number] please", n);
  assert.equal(withoutContacts("write to someone@example.org."), "write to [mail address]");
  for (const s of ["1200 doses left", "2026-07-14", "SPAQ 1 and SPAQ 2, 40 children"]) assert.equal(withoutContacts(s), s);
  const agent = loadAgents().values().next().value, event = { type: "report.received", place: PLACE, at: "2026-07-14T09:00:00Z", data: {} };
  assert.doesNotMatch(JSON.stringify(handlePrompt({ agent, rule, event, facts, outside: "call 0803 555 0142", allowed: [], places: [PLACE] })), /0142/);
});
