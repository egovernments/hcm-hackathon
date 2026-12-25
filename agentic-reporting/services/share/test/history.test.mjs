// The history of a report: who made, changed, planned and sent it, when, and to how many. Only for people who may edit it.
import test from "node:test";
import assert from "node:assert/strict";
import { setup } from "./helpers.mjs";

const read = async (s, who, id) => (await s.call(who, "GET", `/reports/${id}/history`));
const lines = async (s, who, id) => (await read(s, who, id)).body.entries.map((e) => `${e.by.line} ${e.plain}`);

test("history: made, changed, planned, sent and to how many, newest first", async (t) => {
  const s = await setup(); t.after(s.stop); const r = await s.make("state");
  await s.call("state", "PUT", `/reports/${r.id}`, { spec: s.spec({ title: "Daily, new" }), baseVersion: 1, note: "SECRET NOTE" });
  await s.call("state", "PUT", `/reports/${r.id}/access`, { level: "shared", with: [{ person: "district", right: "edit" }] });
  assert.ok((await s.call("state", "POST", "/shares", { reportId: r.id, channel: "email", to: ["me", "district", "supervisor"], format: "link" })).status < 300);
  await s.call("state", "POST", "/schedules", { reportId: r.id, when: { type: "daily", time: "07:00" }, channel: "email", to: ["me"] });
  const file = await s.call("district", "POST", `/reports/${r.id}/export`, { format: "pdf" }); assert.ok(file.status < 300, "somebody it went to downloads it");
  await s.goto("2026-12-22T06:00:05Z");
  const got = await read(s, "state", r.id), l = got.body.entries.map((e) => e.plain); assert.equal(got.status, 200); assert.ok(got.body.entries.every((e) => e.by.name === null && e.by.line.length > 3));
  assert.deepEqual(l, ["sent it to 1 person, as planned", "planned when to send it", "sent it to 3 people", "changed who can open it", "saved version 2", "made it"]);
  assert.deepEqual(got.body.entries.map((e) => e.what), ["sent", "planned", "sent", "shared", "changed", "made"]); assert.deepEqual(got.body.entries.map((e) => e.version).filter(Boolean), [2, 1]);
  assert.equal(got.body.entries[2].people, 3); assert.equal(got.body.entries[0].at.slice(0, 16), "2026-12-22T06:00");
  assert.doesNotMatch(JSON.stringify(got.body), /example\.org|SECRET|Zemebodor\|/, "nobody it went to, no notes");
  assert.deepEqual(await lines(s, "district", r.id), await lines(s, "state", r.id), "somebody who may edit it reads the same");
});

test("history: closed to viewers, to everybody else, and to partners", async (t) => {
  const s = await setup(); t.after(s.stop); const r = await s.make("state", { audience: "partner" });
  await s.call("state", "PUT", `/reports/${r.id}/access`, { level: "shared", with: [{ person: "partner" }, { person: "district" }] });
  for (const who of ["partner", "district"]) { assert.equal((await s.call(who, "GET", `/reports/${r.id}`)).status, 200, `${who} may open it`); const x = await read(s, who, r.id); assert.deepEqual([x.status, x.body.error.code, x.body.entries], [403, "VIEW_ONLY", undefined], who); }
  for (const who of ["supervisor", "national", "analyst"]) if ((await s.call(who, "GET", `/reports/${r.id}`)).status === 404) assert.equal((await read(s, who, r.id)).status, 404, who);
  assert.equal((await read(s, "supervisor", r.id)).status, 404); assert.equal((await read(s, "state", "r_nothere")).status, 404);
  await s.call("state", "PUT", `/reports/${r.id}/access`, { level: "private" }); assert.equal((await read(s, "district", r.id)).status, 404, "access taken back");
});

test("history: a sending that is tried again is one line, one that reached nobody is none, and a shown SMS wasn't sent", async (t) => {
  const s = await setup(); t.after(s.stop); const r = await s.make("state"), sent = async () => (await read(s, "state", r.id)).body.entries.filter((e) => e.what === "sent");
  await s.call("state", "POST", "/schedules", { reportId: r.id, when: { type: "daily", time: "07:00" }, channel: "email", to: ["me", "district"], format: "link" });
  s.mailer.fail = 1; await s.goto("2026-12-22T06:00:05Z"); await s.goto("2026-12-22T06:01:10Z"); assert.deepEqual((await sent()).map((e) => e.people), [2]);
  s.mailer.fail = 99; for (const at of ["06:00:05", "06:01:10", "06:06:20", "06:21:30"]) await s.goto(`2026-12-23T${at}Z`); assert.equal((await sent()).length, 1);
  s.mailer.fail = 0; await s.call("state", "POST", "/shares", { reportId: r.id, channel: "sms", to: ["district"] });
  const [sms] = await sent(); assert.deepEqual([sms.people, sms.simulated, sms.plain], [1, true, "showed a message for 1 person, not really sent"]);
});

test("history: a long one says that it is cut", async (t) => {
  const s = await setup(); t.after(s.stop); const r = await s.make("state"), item = s.app.store.row(r.id), me = { id: "state", tenant: "demo", role: "state", area: "Zemebodor" };
  assert.equal((await read(s, "state", r.id)).body.note, undefined);
  s.app.db.tx(() => { for (let i = 0; i < 230; i++) s.app.store.audit(me, "report.save", { item, version: i + 2 }); });
  const { entries, note } = (await read(s, "state", r.id)).body; assert.equal(entries.length, 200); assert.equal(note, "Only the latest 200 entries are listed.");
});
