// A campaign we don't know is said to be unknown. It never becomes "all campaigns", or another kind of campaign.
import test from "node:test";
import assert from "node:assert/strict";
import * as reading from "../reading.mjs";
import { setup } from "./helpers.mjs";

test("an unknown campaign is refused in every way out, and never widened to all campaigns", async (t) => {
  const s = await setup(); t.after(s.stop); const spec = s.spec({ campaign: "SMC 2025" }), r = await s.make("state", { campaign: "SMC 2025" }), clear = /^"SMC 2025" is not a campaign in the data, so there are no figures to show\. Choose a campaign from the list\.$/;
  const refused = (x, what) => { assert.deepEqual([x.status, x.body.error?.code], [422, "CAMPAIGN"], what); assert.match(x.body.error.message, clear, what); };
  s.data.queries.length = 0;
  refused(await s.call("state", "POST", "/scope", { spec }), "page");
  refused(await s.call("state", "POST", "/export", { spec, format: "pdf" }), "file");
  refused(await s.call("state", "POST", "/preview", { reportId: r.id, channel: "email", to: ["me"] }), "message");
  assert.equal((await s.call("state", "GET", `/reports/${r.id}`)).status, 200, "it still opens, to choose another campaign");
  const when = { type: "condition", time: "07:00", condition: { measure: "success_rate", per: "ward", op: "below", value: 0.99 } };
  refused(await s.call("state", "POST", "/schedules", { reportId: r.id, when, channel: "email", to: ["me"] }), "alert");
  assert.deepEqual([s.sent.length, s.calls.length], [0, 0]);
});

test("an alert whose campaign has gone from the data stops telling, instead of watching all campaigns", async (t) => {
  const s = await setup(); t.after(s.stop); const r = await s.make("state"), when = { type: "condition", time: "07:00", condition: { measure: "success_rate", per: "ward", op: "below", value: 0.99 } };
  const id = (await s.call("state", "POST", "/schedules", { reportId: r.id, when, channel: "email", to: ["me"] })).body.schedule.id;
  await s.call("state", "PUT", `/reports/${r.id}`, { spec: s.spec({ campaign: "SMC 2025" }), baseVersion: 1 }); s.data.queries.length = 0; await s.goto("2026-12-22T06:00:05Z");
  const run = (await s.call("state", "GET", `/schedules/${id}/runs`)).body.runs[0]; assert.equal(run.status, "failed"); assert.match(run.reason, /"SMC 2025" is not a campaign in the data/);
  assert.deepEqual([s.sent.length, s.data.queries.length], [0, 0], "nothing asked, nothing sent");
});

test("no campaign, or a template's blank one, still means every campaign the person may see", async (t) => {
  const s = await setup(); t.after(s.stop); const scope = async (campaign) => (await s.call("state", "POST", "/scope", { spec: s.spec({ campaign }) }));
  assert.deepEqual([(await scope("")).status, (await scope("")).body.notes], [200, []]);
  assert.match((await scope("{{campaign}}")).body.notes.join(), /^No campaign is chosen yet, so figures cover every campaign/);
});

test("an unknown type of campaign isn't counted as malaria medicine: no main figures, and no guess about its target", async (t) => {
  const said = async (type) => { // the same report and the same data; only the type of the campaign differs
    const s = await setup(); t.after(s.stop); s.data.sites = { F1: { at: ["Zemebodor", "Belepim", "Triavizu"], treated: 80 }, F2: { at: ["Zemebodor", "Kelodor", "Pluarambo"], treated: 80 } };
    s.app.db.run("UPDATE campaigns SET type = ? WHERE id = 'SMC 2026'", type); const r = await s.make("state"); s.data.asked.length = 0;
    await s.call("state", "POST", "/shares", { reportId: r.id, channel: "email", to: ["me"], format: "link" }); assert.equal(s.sent.length, 1, "the message still goes"); s.data.silent = [{ group: "Belozu", value: 90, values: { records: 0 } }];
    const when = { type: "condition", time: "07:00", condition: { measure: "success_rate", per: "ward", op: "below", value: 0.1 } }, id = (await s.call("state", "POST", "/schedules", { reportId: r.id, when, channel: "email", to: ["me"] })).body.schedule.id;
    await s.goto("2026-12-22T06:00:05Z"); return { text: s.sent[0].text, alerts: s.sent.length - 1, reason: (await s.call("state", "GET", `/schedules/${id}/runs`)).body.runs[0].reason ?? "", body: s.data.asked.map((a) => a.body ?? "").join() };
  };
  const smc = await said("SMC"), other = await said("VACCINATION");
  assert.match(smc.text, /80\.0% of its target/); assert.equal(smc.alerts, 1);
  assert.doesNotMatch(other.text, /of its target|treatments/); assert.equal(other.alerts, 0); assert.match(other.reason, /sent no records at all couldn't be checked/);
  assert.doesNotMatch(other.body, /"target"|"treated"/, "malaria medicine's measures aren't even asked for");
  const asked = []; await assert.rejects(reading.readCampaign(async (q) => { asked.push(q); return {}; }, { id: "Measles 2026", type: "VACCINATION" }), /don't know how to count a campaign of type VACCINATION/); assert.equal(asked.length, 0);
  assert.deepEqual([reading.targetOf("SMC"), reading.targetOf("ITN"), reading.targetOf("VACCINATION"), reading.targetOf(undefined), reading.targetOf("constructor")], ["target", "target_nets", null, null, null]);
});
