// What a message may consist of, without a server.
import test from "node:test";
import assert from "node:assert/strict";
import { createCore } from "../core.mjs";
import { makeWriting } from "../http/writing.mjs";
import { demoPerson } from "../people.mjs";

const HOME = "Zemebodor/Belepim/Belozu";
function world() { const core = createCore({ at: "2026-07-14T09:00:00Z", say() {} }), w = makeWriting(core, { places: () => [HOME] }), who = demoPerson("supervisor-3"); return { core, send: (more) => w.capture(who, { channel: "call", place: HOME, text: "the medicine is finished", key: "k1", ...more }) }; }
const refused = (work) => assert.throws(work, (e) => e.status === 400 && e.code === "form");
test("a call says whether the caller confirmed the words: false and true are stored, left out stays unknown", () => {
  const { core, send } = world(), data = (more) => core.get(send(more).event.id).data;
  assert.equal(data({ key: "a", confirmed: false }).confirmed, false); assert.equal(data({ key: "b", confirmed: true }).confirmed, true); assert.equal("confirmed" in data({ key: "c" }), false);
  assert.equal(send({ key: "a", confirmed: false }).new, false, "sent again"); assert.throws(() => send({ key: "a", confirmed: true }), (e) => e.status === 409, "the same key can't turn it into a confirmed one"); core.close();
});
test("not for other channels, nothing but true or false, and no field we don't know; nothing is stored then", () => {
  const { core, send } = world(); for (const channel of ["sms", "whatsapp"]) for (const confirmed of [true, false]) refused(() => send({ channel, confirmed }));
  for (const confirmed of ["false", 0, null, {}]) refused(() => send({ confirmed })); for (const more of [{ audio: "x" }, { Confirmed: false }, { from: "0803" }]) refused(() => send(more));
  assert.throws(() => send({ audio: "x" }), /"audio"/); assert.equal(core.read({ type: "report.received" }).length, 0); core.close();
});
test("with every answer the engine stores whether the person who was asked gave it, whatever the page sends", () => {
  const core = createCore({ at: "2026-07-14T09:00:00Z", say() {} }), w = makeWriting(core, { places: () => [HOME] });
  const report = core.append({ type: "report.received", source: "test", key: "r", stand_in: true, trust: "untrusted", actor: { kind: "person", id: "p", role: "supervisor" }, place: HOME, data: { text: "he looks strange" } });
  core.append({ type: "action.done", source: "gate", key: "d", stand_in: true, trust: "trusted", actor: { kind: "connector", id: "c" }, place: HOME, cause: report.id, data: { action_id: "a1", to: { role: "district", place: "Zemebodor/Belepim" } } });
  const asked = (who, more) => core.get(w.reply(demoPerson(who), { action_id: "a1", text: "Thank you, noted", key: who, ...more }).event.id).data.asked;
  assert.equal(asked("district"), true); for (const who of ["state", "national", "supervisor-3"]) assert.equal(asked(who, { asked: true }), false, who); core.close();
});
