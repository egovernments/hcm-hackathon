// A plan sends the report as it was last saved, whether its clock starts it or somebody tries it by hand.
import test from "node:test";
import assert from "node:assert/strict";
import { setup } from "./helpers.mjs";

const spec = (title, from, to, end) => ({ title, range: { from, to }, sections: [{ title: "Coverage", show: "kpi", overRange: "dates", query: { kind: "value", measure: "success_rate", time: { from: `${from}T00:00:00Z`, to: `${end}T00:00:00Z` } } }] });

test("the due run and the test run read the same saved version, with its title and dates", async (t) => {
  const s = await setup(); t.after(s.stop); s.data.sites = { F1: { at: ["Zemebodor", "Belepim", "Triavizu"], treated: 60 } }; s.data.arrived = { "2026-07-03": 6, "2026-07-04": 6, "2026-07-05": 6, "2026-07-30": 6, "2026-07-31": 6, "2026-08-01": 6, "2026-08-02": 6 }; // the clock waits when there is no data
  const r = await s.make("state", spec("First title", "2026-07-03", "2026-07-05", "2026-07-06"));
  const plan = (await s.call("state", "POST", "/schedules", { reportId: r.id, when: { type: "daily", time: "07:00" }, channel: "email", to: ["me"], format: "pdf" })).body.schedule;
  const saved = await s.call("state", "PUT", `/reports/${r.id}`, { spec: s.spec(spec("Second title", "2026-07-30", "2026-08-02", "2026-08-03")), baseVersion: 1 }); assert.equal(saved.status, 200, JSON.stringify(saved.body)); // after the plan was made
  assert.equal((await s.call("state", "POST", `/schedules/${plan.id}/test`, {})).body.run.status, "sent"); await s.goto("2026-12-22T06:00:05Z");
  const runs = s.app.db.all("SELECT r.trigger, m.version, m.status FROM runs r JOIN messages m ON m.run_id = r.id WHERE r.schedule_id = ? ORDER BY r.started_at", plan.id);
  assert.deepEqual(runs.map((x) => ({ ...x })), [{ trigger: "test", version: 2, status: "sent" }, { trigger: "schedule", version: 2, status: "sent" }]);
  assert.equal(s.calls.length, 2); const [byHand, byClock] = s.calls.map((c) => c.spec); assert.deepEqual(byClock, byHand, "the same report goes into both files");
  assert.match(byClock.title, /^Second title/); assert.deepEqual(byClock.sections[0].query.time, { from: "2026-07-30T00:00:00Z", to: "2026-08-03T00:00:00Z" });
  for (const m of s.sent) { assert.match(m.text, /Second title/); assert.doesNotMatch(m.text, /First title/); assert.match(m.subject, /30 July to 2 August 2026/); }
});
