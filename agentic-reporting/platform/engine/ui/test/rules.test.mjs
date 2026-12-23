import test from "node:test";
import assert from "node:assert/strict";
import { byMatter, matterOf, mayDo } from "../public/js/agents.js";

const tell = { do: "message.staff", level: "act" }, label = (id) => ({ "message.staff": "Send a message", "stock.request": "Ask the warehouse for stock", "task.create": "Put a to-do on our list" })[id];
test("rules by matter, the health watchers in one line, the agents' own work last", () => {
  const rules = [{ id: "join", when: { type: "agent.answered" }, handle: "coordinator" }, { id: "a", words: "health", when: { type: "report.received" }, actions: [tell] }, { id: "b", words: "health", when: { type: "stock.reported_out" }, actions: [tell] },
    { id: "stock-reply-arrived", when: { type: "reply.received" }, handle: "none" }, { id: "s", when: { type: "side_effect.reported" }, handle: "safety" }, { id: "r", when: { type: "refusal.reported" }, handle: "coverage" }, { id: "c", when: { type: "clock.hour" }, handle: "data" }];
  const got = byMatter(rules); assert.deepEqual(got.map(([m, list]) => [m, list.length]), [["Children's health", 2], ["Medicine", 1], ["Refusals", 1], ["Missing records", 1], ["How the agents work together", 1]]);
  assert.equal(got[0][1][0].whens.length, 2); assert.equal(matterOf({ when: { type: "something.new" } }), "Other");
});
test("what a rule may do is said without opening it", () => {
  assert.equal(mayDo({ actions: [tell, { do: "stock.request", level: "ask" }, { do: "task.create", level: "act" }], if_unsure: [tell] }, label), "Tells somebody · After a yes: ask the warehouse for stock · By itself: put a to-do on our list");
  assert.equal(mayDo({ actions: [{ do: "task.create", level: "log" }] }, label), "Only writes down: put a to-do on our list"); assert.equal(mayDo({}, label), "Does nothing by itself");
});
