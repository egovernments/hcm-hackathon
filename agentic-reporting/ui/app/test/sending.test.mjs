// The words of the Schedules and Inbox screens, and what an email may do there.
import test from "node:test";
import assert from "node:assert/strict";
import { bytes, here, mailPage, SANDBOX, when } from "../src/sending/mail.mjs";
import { askAgainIn, bothNames, changeAt, fileOf, isDue, ownName, STATE, whoOf } from "../src/sending/words.ts";

test("a link in an email opens a report on this site, or nothing", () => {
  assert.equal(here("https://elsewhere.example.org/r/r_abc?place=A%2FB"), "/r/r_abc?place=A%2FB");
  for (const bad of ["javascript:alert(1)", "https://example.org/x", "https://example.org/r/a/b", "", "//"]) assert.equal(here(bad), null, bad);
});
test("the email's page runs and fetches nothing", () => {
  assert.doesNotMatch(SANDBOX, /allow-(scripts|same-origin|forms|top-navigation)/);
  assert.match(mailPage("<b>x</b>"), /^<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'/);
});
test("times are Lagos time, and near days have names, also the next sending", () => {
  const now = new Date("2026-03-10T10:00:00Z");
  assert.equal(when("2026-03-10T06:00:00Z", now), "Today, 07:00"); assert.equal(when("2026-03-09T23:30:00Z", now), "Today, 00:30");
  assert.equal(when("2026-03-11T06:00:00Z", now), "Tomorrow, 07:00"); assert.equal(when("2026-03-02T06:00:00Z", now), "2 March, 07:00"); assert.equal(bytes(2_340_000), "2.3 MB");
});
test("who gets it and with what file", () => {
  const to = (...l) => ({ to: l.map((label, i) => ({ key: String(i), label })) });
  assert.equal(whoOf(to("Every state manager", "District A")), "every state manager and District A"); assert.equal(whoOf(to("A", "B", "C", "D", "E")), "A, B, C and 2 more");
const by = (...l) => fileOf({ channels: l.map(([channel, format]) => ({ channel, format })) });
  assert.equal(by(["email", "pdf"], ["email", "docx"]), "By email, with PDF and Word."); assert.equal(by(["email", "link"]), "By email, with a link and no file.");
  assert.equal(fileOf({ channels: [{ channel: "email", format: "pdf", formats: ["pdf", "docx"] }] }), "By email, with PDF and Word.", "one email with two files");
  assert.equal(by(["email", "pdf"], ["sms", null], ["whatsapp", null]), "By email, with PDF. By SMS and WhatsApp, simulated: nothing leaves this service.");
  for (const s of ["planned", "sending", "sent", "partly_sent", "not_sent", "paused", "stopped"]) assert.ok(STATE[s], s);
});
test("a report from Report setup is changed there, any other one in the editor", () => { assert.equal(changeAt("r_a", true), "#/setup/r_a"); assert.equal(changeAt("r_a", false), "#/report/r_a"); });
test("the report's name comes first, the schedule's own name only if it differs", () => {
  const s = (name) => ({ name, report: { id: "r_a", title: "Daily report" } });
  assert.equal(ownName(s("daily report ")), ""); assert.equal(bothNames(s("Daily report")), "Daily report"); assert.equal(bothNames(s("Morning report")), "Daily report, Morning report");
});
test("a time that has passed is not called the next one, and the list asks again after it", () => {
  const now = Date.parse("2026-03-10T07:12:00Z"), s = (nextRunAt, active = true) => ({ nextRunAt, active });
  assert.equal(isDue(s("2026-03-10T07:00:00Z"), now), true); assert.equal(isDue(s("2026-03-10T07:11:30Z"), now), false); assert.equal(isDue(s("2026-03-10T08:00:00Z"), now), false); assert.equal(isDue(s("2026-03-10T07:00:00Z", false), now), false); assert.equal(isDue(s(null), now), false);
  assert.equal(askAgainIn([s("2026-03-10T07:22:00Z"), s("2026-03-11T07:00:00Z")], now), 661000); assert.equal(askAgainIn([s("2026-03-10T07:00:00Z")], now), 60000); assert.equal(askAgainIn([s("2026-03-20T07:00:00Z"), s(null)], now), null); assert.equal(askAgainIn([], now), null);
});
