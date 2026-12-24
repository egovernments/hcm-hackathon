// What is said about sending: a preview never sounds like a message somebody got, and an email that failed beside it is never hidden.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { typedWords } from "../public/js/typed.js";
import { nextStep, nobodyGets, whoAnswers, setSending, ways } from "../public/js/sending.js";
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
test("the page says whether a model or prepared answers read the messages, and only when the engine says so", () => {
  assert.equal(whoAnswers({ answers: "prepared" }), "The agents' answers are prepared for this demo. No AI model reads the messages here.");
  assert.equal(whoAnswers({ answers: "model" }), "An AI model reads the messages here. It can be wrong. If a prepared answer stands in for it, the story says so.");
  for (const s of [null, {}, { answers: "off" }, { answers: null }, { answers: true }]) assert.equal(whoAnswers(s), "");
});
test("at every field for a person's words stands whether a model reads them, and nothing is promised about numbers", async () => {
  assert.equal(typedWords(true, false), "An AI model reads this text. Please don't write names or phone numbers."); assert.equal(typedWords(true, true), typedWords(true, false));
  assert.equal(typedWords(false, true), "Please don't write names or phone numbers."); assert.equal(typedWords(false, false), "");
  assert.equal(typedWords(true, true, true), "No AI model reads this text. Please don't write names or phone numbers."); assert.equal(typedWords(false, true, true), typedWords(false, true));
  const { readdir, readFile } = await import("node:fs/promises"), dir = new URL("../public/js/", import.meta.url); let fields = 0;
  for (const f of await readdir(dir)) { const js = await readFile(new URL(f, dir), "utf8"), here = (js.match(/h\("textarea"|h\("input", \{ class: "dg-input", name: "reply"/g) ?? []).length; fields += here; assert.equal((js.match(/typedHint\((?!id)/g) ?? []).length, here, f); }
  assert.equal(fields, 3);
});
test("while calls ring on our call page, nothing says that they are only shown here; with the setting off every sentence stays", () => {
  const on = (s, more) => ({ sending: { ...s, nobody_real: true, channels: { ...MAIL.sending.channels, call: "own_page", ...more } } });
  assert.equal(nobodyGets(on({ simulated: false })), "SMS and WhatsApp are only shown here. Phone calls ring on our own call page. Emails go to our test inbox. No real person gets anything.");
  assert.equal(nobodyGets(on({ simulated: true }, { email: "preview" })), "SMS, WhatsApp and emails are only shown here. Phone calls ring on our own call page. No real person gets anything.");
  assert.equal(nobodyGets({ sending: { ...on({ simulated: false }).sending, nobody_real: false } }), ""); assert.match(nextStep("own_page"), /our own call page/);
  assert.equal(nobodyGets({ sending: { simulated: true, nobody_real: true, channels: { ...MAIL.sending.channels, email: "preview" } } }), "Messages are simulated. Nobody receives anything.");
  setSending(on({ simulated: false })); assert.deepEqual(ways(done({ connector: "call", action: "call.staff" })), []);
});
