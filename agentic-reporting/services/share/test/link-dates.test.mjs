// A link opens the days that were sent, also when the plan or the hand that sent it chose others than the report has.
import test from "node:test";
import assert from "node:assert/strict";
import { linkDates } from "../ranges.mjs";
import { setup } from "./helpers.mjs";

const kpi = (time) => [{ title: "Coverage", show: "kpi", overRange: "dates", query: { kind: "value", measure: "success_rate", ...(time && { time }) } }];
const LAST = { from: "2026-08-29", to: "2026-08-31" }, FIXED = { title: "Three days", sections: kpi({ from: "2026-07-03T00:00:00Z", to: "2026-07-06T00:00:00.000Z" }) };
/** The days in the first link of a text: [from, to, version]. */
const days = (text) => { const q = new URL(/http[^\s"<]+/.exec(text)[0]).searchParams; return [q.get("from"), q.get("to"), q.get("v")]; };
const daily = (range) => ({ type: "daily", time: "07:00", ...(range && { range }) });

test("a plan about the last days: the email's link and the one in the inbox name the days that were sent", async (t) => {
  const s = await setup(); t.after(s.stop); const r = await s.make("state");
  assert.equal((await s.call("state", "POST", "/schedules", { reportId: r.id, when: daily({ last: 3 }), channel: "email", to: ["me", "district"], format: "pdf" })).status, 201);
  await s.goto("2026-12-23T06:00:05Z"); assert.equal(s.sent.length, 2);
  for (const m of s.sent) { assert.deepEqual(days(m.text), [LAST.from, LAST.to, "1"]); assert.ok(m.html.includes(`from=${LAST.from}`)); }
  for (const who of ["state", "district"]) assert.deepEqual(days((await s.call(who, "GET", "/inbox")).body.messages.find((m) => m.channel === "email").link), [LAST.from, LAST.to, "1"]);
});
test("sent by hand for chosen days: the preview, the email and an SMS all name them", async (t) => {
  const s = await setup(); t.after(s.stop); const r = await s.make("state"), range = { from: "2026-07-30", to: "2026-08-02" }, body = { reportId: r.id, to: ["district"], range };
  assert.deepEqual(days((await s.call("state", "POST", "/preview", { ...body, channel: "email" })).body.preview.text), [range.from, range.to, "1"]);
  await s.call("state", "POST", "/shares", { ...body, channel: "email", format: "pdf" }); assert.deepEqual(days(s.sent[0].text), [range.from, range.to, "1"]);
  await s.call("state", "POST", "/shares", { ...body, channel: "sms" }); assert.deepEqual(days((await s.call("district", "GET", "/inbox")).body.messages.find((m) => m.channel === "sms").link), [range.from, range.to, "1"]);
});
test("no days in the link when the saved report has the same ones, or none, or goes to a partner", async (t) => {
  const s = await setup(); t.after(s.stop); const fixed = await s.make("state", FIXED), plain = await s.make("state"), outside = await s.make("state", { audience: "partner" });
  const send = async (r, to, range) => { const x = await s.call("state", "POST", "/shares", { reportId: r.id, channel: "email", to: [to], format: "pdf", ...(range && { range }) }); assert.equal(x.status, 201, JSON.stringify(x.body)); return days(s.sent.at(-1).text).slice(0, 2); };
  assert.deepEqual(await send(fixed, "district"), [null, null]); assert.deepEqual(await send(fixed, "district", { from: "2026-07-03", to: "2026-07-05" }), [null, null]); assert.deepEqual(await send(fixed, "district", { last: 3 }), [LAST.from, LAST.to]);
  assert.deepEqual(await send(plain, "district"), [null, null]); assert.deepEqual(await send(outside, "partner", { last: 3 }), [null, null]);
  const { linkFor } = s.app.engine; assert.doesNotMatch(linkFor({ id: outside.id }, { id: "partner", role: "partner", tenant: "demo" }, null, 1, { dates: LAST }), /from=|to=/);
});
test("a report about its own last days moves on, so its link names the days as well", () => {
  assert.deepEqual(linkDates(LAST, { range: { last: 3 }, sections: kpi({ last: "3d" }) }, []), LAST); assert.equal(linkDates(LAST, { range: LAST, sections: kpi() }, []), null); assert.equal(linkDates(null, { sections: kpi() }, []), null);
});
