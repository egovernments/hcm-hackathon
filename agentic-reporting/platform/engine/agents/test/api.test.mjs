import "../../../../services/share/test/people-list.mjs"; // a made-up list of names
import { test } from "node:test";
import assert from "node:assert/strict";
import { append, createCore, read, use } from "../../core/api.mjs";
import { agents, handle, judge, start, stop } from "../api.mjs";

const rule = { id: "stock-out-reported", title: "A place reports that a medicine ran out", handle: "stock", actions: [{ do: "message.staff", to: "agent.reports_to", level: "act" }] };
const report = (key) => append({ type: "stock.reported_out", source: "test", key, stand_in: true, actor: { kind: "person", id: "p_1" }, place: "Zemebodor/Belepim/Belozu", data: { text: "no more medicine" } });
const facts = { "stock.balance": { value: 12, unit: "doses", as_of: "2026-07-14T08:00:00Z" } };

test("the public functions, on Core's log", async (t) => {
  use(createCore({ at: "2026-07-14T09:00:00Z" })); t.after(stop);
  assert.deepEqual(agents().map((a) => a.id), ["belepim", "kelodor"].flatMap((d) => ["stock", "data", "coverage", "safety", "coordinator"].map((k) => `${k}-${d}`)));
  assert.equal((await handle(report("a"), rule, facts)).failed, "stopped", "nothing before start()");
  await start({ mode: () => ({ mode: "normal" }), env: { ENGINE_THINK: "stand-in" } });
  const e = report("b");
  assert.equal(await judge("Is it a shortage today?", e, facts, { rule }), "yes");
  assert.equal((await handle(e, rule, facts)).proposals.length, 1);
  assert.deepEqual(read({ chain: e.chain }).map((x) => x.type), ["stock.reported_out", "agent.called", "agent.answered", "agent.called", "agent.answered"]);
  stop();
  assert.equal((await handle(report("c"), rule, facts)).failed, "stopped");
});
test("the real model can't start by accident", async () => {
  const mode = () => "normal";
  await assert.rejects(start({ mode, env: { ENGINE_REAL_MODEL: "something-else" } }));
  await assert.rejects(start({ mode, env: { ENGINE_REAL_MODEL: "claude-sonnet-5-6", ENGINE_THINK: "stand-in" } }));
  await assert.rejects(start({ mode, env: { ENGINE_THINK: "other" } }));
  await assert.rejects(start({ env: {} }));
});
test("the real model without a usable record of costs: the engine starts, nothing is paid, the boss hears about it", async (t) => {
  use(createCore({ at: "2026-07-14T09:00:00Z" })); t.after(stop); t.mock.method(console, "error", () => {});
  // The SDK needs some key to start. It is never used: no call leaves without a record of costs.
  process.env.ANTHROPIC_API_KEY ??= "not-a-key"; t.after(() => { if (process.env.ANTHROPIC_API_KEY === "not-a-key") delete process.env.ANTHROPIC_API_KEY; });
  await start({ mode: () => "normal", env: { ENGINE_REAL_MODEL: "claude-sonnet-5-6", ENGINE_SPEND_FILE: "/nowhere/spend.db" } });
  const a = await handle(report("d"), rule, facts);
  assert.deepEqual([a.failed, a.proposals.length, read({ type: "agent.called" }).length], ["budget", 1, 0]);
  assert.equal(read({ type: "agent.failed" })[0].data.reason, "The AI model can't be used at the moment.", "what is wrong with the file is not for the page");
  assert.equal(read({ type: "limit.reached" }).length, 0, "no limit was reached");
  assert.match(console.error.mock.calls.map((c) => c.arguments.join(" ")).join("\n"), /ENGINE_SPEND_FILE can't be read and written/);
  const known = append({ type: "report.received", source: "test", key: "known", stand_in: true, trust: "untrusted", actor: { kind: "person", id: "p_1" }, place: "Zemebodor/Belepim/Belozu", data: { text: "SPAQ is finished here", channel: "web" } });
  assert.equal(await judge("Does it report a shortage today?", known, facts, { rule }), "yes");
  assert.equal(read({ type: "agent.answered" }).at(-1).data.why, "The AI model can't be used at the moment, so a prepared answer stands in.");
  assert.equal(read({ type: "agent.called" }).length, 0, "nothing was asked");
  const other = append({ type: "report.received", source: "test", key: "other", stand_in: true, trust: "untrusted", actor: { kind: "person", id: "p_1" }, place: "Zemebodor/Belepim/Belozu", data: { text: "We need more medicine", channel: "web" } });
  assert.equal(await judge("Does it report a shortage today?", other, facts, { rule }), "failed");
  assert.equal(read({ type: ["agent.failed"] }).filter((x) => x.data.for === other.id).length, 1, "no second try");
});
