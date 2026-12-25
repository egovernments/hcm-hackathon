// A person says what their message is about. A wrong or a narrow choice must never hide a sick child, and "medicine ran out" needs no model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ABOUT } from "../../ui/public/js/capture.js";
import { BELOZU, world } from "./world.mjs";

const send = (w, type, text) => w.core.append({ type, source: "capture", key: `k:${type}:${text}`, stand_in: true, trust: "untrusted", actor: { kind: "person", id: "supervisor", role: "supervisor" }, place: BELOZU, campaign: "SMC 2026", data: { text, channel: "sms" } });
const toBoss = (w) => w.all("action.done").filter((e) => e.data.action === "message.staff" && e.data.to.role === "district");

for (const [type, label] of ABOUT) test(`"${label}": a sign of illness in the words reaches the officer, whatever was chosen`, async () => {
  const w = world(); send(w, type, "No more medicine, and a child has collapsed. She was vomiting"); await w.rest();
  assert.ok(toBoss(w).some((e) => e.data.health === true), toBoss(w).map((e) => e.data.text).join("\n"));
});
test("\"Medicine ran out\" waits for the officer's yes, also when no model answers", async () => {
  const none = async () => "failed", w = world({ judge: none, handle: async () => ({ finding: "", reason: "", facts_used: [], proposals: [], failed: "off" }) });
  send(w, "stock.reported_out", "SPAQ is finished here"); await w.rest();
  assert.equal(w.all("action.asked").filter((e) => e.data.action === "stock.request").length, 1); assert.ok(toBoss(w).length >= 1);
});
