import test from "node:test";
import assert from "node:assert/strict";
import { named, verdict } from "../public/js/propose.js";
import { proposedBy } from "../public/js/waiting.js";
import { setViewer } from "../public/js/words.js";

test("before sending, the page says what will happen, and the button says the same", () => {
  setViewer(null); const now = verdict({ level: "act", reason: "You may do this yourself.", sending: "preview" });
  assert.equal(now.title, "This happens at once"); assert.equal(now.button, "Do it now"); assert.match(now.lines.join(" "), /only shown here/);
  const ask = verdict({ level: "ask", waits_for: { role: "state", role_label: "State programme manager", place: "Z" }, sending: "test_inbox" });
  assert.equal(ask.title, "The state programme manager in Z has to say yes first"); assert.equal(ask.button, "Ask for a yes"); assert.match(ask.lines.join(" "), /can't say yes to it yourself.*test inbox/);
  assert.equal(verdict({ level: "log", reason: "x" }).button, "Write it down");
});
test("what the rules forbid has no button, and an unknown answer promises nothing", () => {
  for (const level of ["never", "something new", undefined]) { const v = verdict({ level, reason: "The engine is stopped." }); assert.equal(v.button, null); assert.equal(v.title, "This can't be done"); assert.deepEqual(v.lines, ["The engine is stopped."]); }
});
test("a request says which person proposed it, or which agent", () => {
  setViewer(null); assert.equal(proposedBy({ person: true, role: "district", role_label: "District data officer", place: "Z/Belepim" }), "the district data officer in Belepim"); assert.equal(proposedBy({ name: "Stock agent" }), "Stock agent"); assert.equal(proposedBy(undefined), "not known");
});
test("the recipient for the whole campaign stands there without a place", () => {
  assert.equal(named({ role_label: "National programme manager", place: "*" }), "National programme manager"); assert.equal(named({ role_label: "National programme manager", place: null }), "National programme manager"); assert.equal(named({ role_label: "Field supervisor", place: "Z/Belepim/Belozu" }), "Field supervisor, Belozu, Belepim");
});
