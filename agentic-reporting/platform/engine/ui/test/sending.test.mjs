// What is said about sending: a preview never sounds like a message somebody got, and an email that failed beside it is never hidden.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { nobodyGets, prepared, setSending, ways } from "../public/js/sending.js";
import { standing, step } from "../public/js/words.js";

const MAIL = { sending: { simulated: false, nobody_real: true, channels: { whatsapp: "preview", sms: "preview", call: "preview", email: "test_inbox", hcm: "preview" } } }, TODAY = { sending: { simulated: true } };
const done = (more = {}, type = "action.done") => ({ id: "e1", chain: "c", type, at: "2026-07-14T09:00:00Z", place: "Z/Belepim/Belozu", stand_in: true, data: { action_id: "a", action: "message.staff", label: "Send a message", connector: "whatsapp", to: { role: "district", role_label: "District data officer" }, text: "No medicine left.", ...more } });
const said = (e) => ways(e).map((w) => w.text).join(" "), mail = (result, more) => done({ also: [{ connector: "email", result, ...more }] });
afterEach(() => setSending(null));

test("the sentence at the top says only what the engine says", () => {
  assert.equal(nobodyGets(TODAY), "Messages are simulated. Nobody receives anything.");
  assert.equal(nobodyGets(MAIL), "SMS, WhatsApp and phone calls are only shown here. Emails go to our test inbox. No real person gets anything.");
  for (const s of [null, {}, { sending: {} }, { sending: { simulated: false } }, { sending: { simulated: "yes" } }, { sending: { ...MAIL.sending, nobody_real: false } }, { sending: { ...MAIL.sending, nobody_real: undefined } }, { sending: { ...MAIL.sending, channels: { email: "real" } } }]) assert.equal(nobodyGets(s), "");
});
test("with the setting off nothing changes", () => {
  for (const s of [TODAY, null, { sending: { simulated: false } }]) {
    setSending(s); assert.match(step(done()).text, /got a message by WhatsApp$/); assert.deepEqual(ways(done()), []); assert.equal(standing([done()]).word, "Message sent"); assert.equal(standing([done({ connector: "call" })]).word, "Phone call made");
  }
});
test("a preview is called a preview, and nobody 'got' it", () => {
  setSending(MAIL);
  for (const [connector, words] of [["whatsapp", /^WhatsApp message to /], ["sms", /^SMS message to /], ["call", /^Phone call to /]]) {
    const e = done({ connector }); assert.match(step(e).text, words); assert.doesNotMatch(step(e).text, /\bgot\b/); assert.match(said(e), /^Preview only/); assert.equal(standing([e]).word, "Message shown here");
  }
  assert.match(step(done({ connector: "email" })).text, /got a message by email$/); assert.equal(said(done({ connector: "email" })), "It went to our test inbox."); assert.deepEqual(ways(done({ connector: "hcm" })), []);
});
test("the email beside a preview: sent, failed or not known", () => {
  setSending(MAIL);
  assert.match(said(mail("done")), /Preview only.*Also sent by email, to our test inbox\.$/); assert.equal(standing([mail("done")]).word, "Message sent");
  const bad = mail("failed", { reason: "The test inbox didn't answer." }); assert.match(said(bad), /The email wasn't sent: The test inbox didn't answer\.$/); assert.equal(ways(bad).at(-1).bad, true); assert.notEqual(standing([bad]).word, "Message sent");
  for (const x of ["unsure", "something new"]) { assert.match(said(mail(x)), /may or may not have been sent/); assert.equal(ways(mail(x)).at(-1).bad, true); }
  assert.match(said(mail("failed")), /The reason isn't known/);
});
test("a failed preview still tells what became of the email", () => {
  setSending(MAIL); for (const t of ["action.failed", "action.unsure"]) assert.match(said({ ...mail("done"), type: t }), /Also sent by email/);
  assert.deepEqual(ways({ ...mail("done"), type: "action.asked" }), []);
});
test("an email that failed is told even if the engine says nothing about its channels", () => { assert.match(said(mail("failed", { reason: "x." })), /wasn't sent: x\./); });
test("prepared answers are pointed out, and only when the engine says so", () => {
  assert.equal(prepared({ answers: "prepared" }), "The agents' answers are prepared for this demo. No AI model reads the messages here.");
  for (const s of [null, {}, { answers: "model" }, { answers: "off" }, { answers: null }, { answers: true }]) assert.equal(prepared(s), "");
});
