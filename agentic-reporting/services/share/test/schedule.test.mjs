import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { nextRun, nextRuns, toInstant, fits } from "../time.mjs";
import { allowedAddress, makeMailer } from "../mail.mjs";
import * as M from "../message.mjs";
import { syncTemplates } from "../seed.mjs";
import { setup } from "./helpers.mjs";

const Z = "Africa/Lagos";
test("times are in the campaign's zone, across clock changes", () => {
  assert.equal(nextRun({ type: "daily", time: "07:00" }, { timezone: Z }, "2026-12-22T05:59:59Z"), "2026-12-22T06:00:00.000Z");
  assert.equal(nextRun({ type: "daily", time: "07:00" }, { timezone: Z }, "2026-12-22T06:00:00Z"), "2026-12-23T06:00:00.000Z", "strictly after");
  assert.equal(nextRun({ type: "daily", time: "00:30" }, { timezone: Z }, "2026-12-22T23:00:00Z"), "2026-12-22T23:30:00.000Z", "already tomorrow in Lagos");
  assert.equal(toInstant("2026-03-29", "02:30", "Europe/Berlin").toISOString(), "2026-03-29T01:30:00.000Z", "hour that does not exist");
  assert.equal(toInstant("2026-10-25", "02:30", "Europe/Berlin").toISOString(), "2026-10-25T00:30:00.000Z", "hour that happens twice: once, the first");
  assert.equal(nextRuns({ type: "daily", time: "02:30" }, { timezone: "Europe/Berlin", endsOn: "2026-10-26" }, "2026-10-24T12:00:00Z").length, 2);
});
test("campaign days, end of cycle and the last day", () => {
  const cycles = [{ from: "2026-12-21", to: "2026-12-22" }, { from: "2027-01-18", to: "2027-01-19" }], ctx = { timezone: Z, cycles };
  assert.deepEqual(nextRuns({ type: "campaign_days", time: "18:30" }, ctx, "2026-12-22T00:00:00Z").map((d) => d.slice(0, 10)), ["2026-12-22", "2027-01-18", "2027-01-19"]);
  assert.deepEqual(nextRuns({ type: "end_of_cycle", time: "09:00" }, ctx, "2026-12-01T00:00:00Z").map((d) => d.slice(0, 10)), ["2026-12-22", "2027-01-19"]);
  assert.equal(nextRun({ type: "daily", time: "09:00" }, { timezone: Z, endsOn: "2026-12-22" }, "2026-12-22T12:00:00Z"), null);
});
test("addresses: only example.org and example.com, checked in the API and in the mailer", async (t) => {
  for (const a of ["a@example.org", "x.y+z@team.example.com", "A@EXAMPLE.ORG"]) assert.equal(allowedAddress(a), true, a);
  for (const a of ["a@gmail.com", "a@example.org.evil.com", "a@notexample.org", "a@example.net", "a@example.org, b@gmail.com", "a@example.org\nBcc: b@gmail.com", "<a@example.org>", "a@b@example.org", '"x"@example.org', "a@example.org\u0000", "", null, { a: 1 }]) assert.equal(allowedAddress(a), false, String(a));
  await assert.rejects(makeMailer({ port: 1 }).send({ to: "a@gmail.com" }), /example\.org/);
  for (const port of [25, 465, 587, "587"]) assert.throws(() => makeMailer({ port }), /real mail server/);
  const s = await setup(); t.after(s.stop);
  const r = await s.make("state", { audience: "partner" });
  for (const to of ["someone@gmail.com", "a@example.org,b@gmail.com"]) {
    const x = await s.call("state", "POST", "/shares", { reportId: r.id, channel: "email", to: [to] });
    assert.equal(x.body.error.code, "ADDRESS_NOT_ALLOWED");
    assert.equal((await s.call("state", "POST", "/schedules", { reportId: r.id, when: { type: "daily", time: "07:00" }, channel: "email", to: [to] })).body.error.code, "ADDRESS_NOT_ALLOWED");
  }
  assert.equal(s.sent.length, 0);
  assert.equal((await s.call("state", "POST", "/shares", { reportId: r.id, channel: "sms", to: ["+2348000000"] })).body.error.code, "NO_NUMBERS");
});
const daily = { when: { type: "daily", time: "07:00" }, channel: "email" };
test("a daily schedule sends once at its time, each person for their own area", async (t) => {
  const s = await setup(); t.after(s.stop);
  const r = await s.make("district");
  const made = await s.call("district", "POST", "/schedules", { reportId: r.id, ...daily, to: ["me", "supervisor"] });
  assert.equal(made.status, 201); const id = made.body.schedule.id;
  assert.equal(made.body.schedule.when.endsOn, "2027-01-08", "ends with the campaign");
  await s.goto("2026-12-22T05:59:00Z"); assert.equal(s.sent.length, 0);
  await s.goto("2026-12-22T06:00:05Z"); assert.deepEqual(s.sent.map((m) => m.to), ["district@example.org", "supervisor@example.org"]);
  await Promise.all([s.app.engine.tick(), s.app.engine.tick()]); await s.goto("2026-12-22T06:00:20Z"); assert.equal(s.sent.length, 2);
  assert.match(s.sent[0].text, /200 visits so far in Belepim/); assert.match(s.sent[1].text, /100 visits so far in Triavizu ward, Belepim/);
  assert.equal(s.calls.length, 2, "one file per area"); assert.equal(s.calls[1].who.role, "supervisor");
  assert.ok(s.calls[1].spec.sections.every((x) => x.query.filters.some((f) => f.value === "Triavizu")));
  const runs = (await s.call("district", "GET", `/schedules/${id}/runs`)).body.runs; assert.equal(runs[0].status, "sent");
  await s.goto("2026-12-23T06:00:00Z"); assert.equal(s.sent.length, 4);
  assert.equal((await s.call("supervisor", "GET", "/inbox")).body.messages.length, 2);
  assert.equal((await s.call(["supervisor", "supervisor-2"], "GET", "/inbox")).body.messages.length, 0);
});
test("two workers on one database do not send twice", async (t) => {
  const a = await setup(); t.after(a.stop);
  const b = await setup({ dbPath: join(a.dir, "t.db"), mailer: a.mailer }); t.after(b.stop);
  const r = await a.make("district"); await a.call("district", "POST", "/schedules", { reportId: r.id, ...daily, to: ["me"] });
  a.time.at = b.time.at = new Date("2026-12-22T06:00:01Z");
  await Promise.all([a.app.engine.tick(), b.app.engine.tick()]);
  assert.equal(a.app.db.get("SELECT count(*) n FROM runs").n, 1); assert.equal(a.sent.length, 1);
});
test("failures are recorded and retried, then given up; people already served are not sent to again", async (t) => {
  const s = await setup(); t.after(s.stop);
  const r = await s.make("district"); const id = (await s.call("district", "POST", "/schedules", { reportId: r.id, ...daily, to: ["me", "supervisor"] })).body.schedule.id;
  const last = async () => (await s.call("district", "GET", `/schedules/${id}/runs`)).body.runs[0];
  s.mailer.fail = 1; await s.goto("2026-12-22T06:00:00Z");
  assert.equal(s.sent.length, 1); assert.equal((await last()).status, "running"); assert.equal((await last()).retryAt, "2026-12-22T06:01:00.000Z"); assert.equal((await last()).deliveries[0].status, "failed");
  await s.goto("2026-12-22T06:00:30Z"); assert.equal(s.sent.length, 1, "not before its time");
  await s.goto("2026-12-22T06:01:00Z"); assert.deepEqual(s.sent.map((m) => m.to).sort(), ["district@example.org", "supervisor@example.org"]); assert.equal((await last()).status, "sent");
  s.data.down = true;
  for (const at of ["06:00:00", "06:01:00", "06:06:00", "06:21:00", "06:40:00"]) await s.goto(`2026-12-23T${at}Z`);
  assert.equal(s.sent.length, 2, "never a report with blank numbers"); assert.equal((await last()).status, "failed"); assert.equal((await last()).attempts, 4); assert.match((await last()).reason, /cannot reach the data/);
  assert.ok((await s.call("district", "GET", "/audit?outcome=failed")).body.entries.length >= 4);
});
test("a crash after sending does not send again", async (t) => {
  const s = await setup(); t.after(s.stop);
  const r = await s.make("district"); await s.call("district", "POST", "/schedules", { reportId: r.id, ...daily, to: ["me"] });
  await s.goto("2026-12-22T06:00:00Z");
  s.app.db.run("UPDATE messages SET status = 'sending'"); s.app.db.run("UPDATE runs SET status = 'running', finished_at = NULL");
  await s.goto("2026-12-22T06:00:30Z"); assert.equal(s.sent.length, 1); assert.equal(s.app.db.get("SELECT status FROM messages").status, "sent");
});
test("after an outage only the latest run counts, and an old one is marked missed", async (t) => {
  const s = await setup(); t.after(s.stop);
  const r = await s.make("district"); const id = (await s.call("district", "POST", "/schedules", { reportId: r.id, ...daily, to: ["me"] })).body.schedule.id;
  await s.goto("2026-12-25T08:00:00Z"); assert.equal(s.sent.length, 1);
  assert.deepEqual((await s.call("district", "GET", `/schedules/${id}/runs`)).body.runs.map((x) => x.status).sort(), ["missed", "sent"]);
  await s.goto("2026-12-26T20:00:00Z"); assert.equal(s.sent.length, 1, "14 hours late is too late");
});
test("a limit is written as it was typed; the share beside it has its decimal", () => {
  assert.deepEqual([0.7, 0.725, 0.07, 1, 0.29].map((v) => M.formatLimit(v, "percent")), ["70%", "72.5%", "7%", "100%", "29%"]); assert.equal(M.formatValue(0.7, "percent"), "70.0%"); assert.equal(M.formatLimit(12, "number"), "12");
});
test("a condition sends when an area newly meets it, only to people who cover it, never on tiny numbers", async (t) => {
  const s = await setup(); t.after(s.stop);
  const r = await s.make("state");
  const when = { type: "condition", time: "07:00", condition: { measure: "success_rate", per: "ward", op: "below", value: 0.7 } };
  const id = (await s.call("state", "POST", "/schedules", { reportId: r.id, when, channel: "email", to: ["me", "role:district"] })).body.schedule.id;
  const last = async () => (await s.call("state", "GET", `/schedules/${id}/runs`)).body.runs[0];
  s.data.wards.Tiny[1] = 0.1; // 12 records: too few to judge
  await s.goto("2026-12-22T06:00:00Z"); assert.equal(s.sent.length, 0); assert.equal((await last()).status, "not_met");
  s.data.wards.Pluarambo[1] = 0.6;
  await s.goto("2026-12-23T06:00:00Z"); assert.deepEqual(s.sent.map((m) => m.to), ["state@example.org", "district-2@example.org"]); assert.match(s.sent[0].subject, /1 ward went below 70% .*Pluarambo ward \(60\.0%\)/);
  await s.goto("2026-12-24T06:00:00Z"); assert.equal(s.sent.length, 2, "still low is not news");
  s.data.wards.Pluarambo[1] = 0.8; await s.goto("2026-12-25T06:00:00Z"); s.data.wards.Pluarambo[1] = 0.5; await s.goto("2026-12-26T06:00:00Z"); assert.equal(s.sent.length, 4, "low again is");
  s.data.wards.Triavizu[1] = 0.5; s.mailer.fail = 99;
  for (const at of ["06:00", "06:01", "06:06", "06:21"]) await s.goto(`2026-12-27T${at}:00Z`);
  assert.equal((await last()).status, "failed"); s.mailer.fail = 0;
  await s.goto("2026-12-28T06:00:00Z"); assert.equal(s.sent.length, 6, "an alert that never left fires again");
});
test("supervisors and partners schedule only for themselves", async (t) => {
  const s = await setup(); t.after(s.stop);
  const a = await s.make("supervisor"), b = await s.make("partner", { audience: "partner" });
  assert.equal((await s.call("supervisor", "POST", "/schedules", { reportId: a.id, ...daily, to: ["me"] })).status, 201);
  assert.equal((await s.call("supervisor", "POST", "/schedules", { reportId: a.id, ...daily, to: ["district"] })).status, 403);
  assert.equal((await s.call("partner", "POST", "/schedules", { reportId: b.id, ...daily })).status, 201);
  assert.equal((await s.call("partner", "POST", "/schedules", { reportId: b.id, ...daily, to: ["state"] })).body.error.code, "UNKNOWN_PERSON");
});
test("a schedule stops and tells the next person up when its owner loses access or the campaign ends", async (t) => {
  const s = await setup(); t.after(s.stop);
  const r = await s.make("state"); await s.call("state", "PUT", `/reports/${r.id}/access`, { level: "shared", with: [{ person: "district" }] });
  const id = (await s.call("district", "POST", "/schedules", { reportId: r.id, ...daily, to: ["me"] })).body.schedule.id;
  await s.call("state", "PUT", `/reports/${r.id}/access`, { level: "private" });
  await s.goto("2026-12-22T06:00:00Z"); assert.equal(s.sent.length, 0);
  assert.equal(s.app.db.get("SELECT active FROM schedules WHERE id = ?", id).active, 0);
  for (const who of ["district", "state"]) assert.match((await s.call(who, "GET", "/inbox")).body.messages[0].subject, /stopped/);
  assert.equal((await s.call("state", "POST", "/schedules", { reportId: r.id, when: { type: "daily", time: "07:00", endsOn: "2027-06-01" }, channel: "email", to: ["me"] })).body.error.code, "ENDS_ON");
  s.time.at = new Date("2027-02-01T00:00:00Z");
  assert.equal((await s.call("state", "GET", `/reports/${r.id}?scoped=1`)).body.error.code, "CAMPAIGN_ENDED");
  assert.equal((await s.call("state", "POST", `/reports/${r.id}/export`, { format: "pdf" })).status, 403);
});
test("test runs go to me, a double click is one run, and a repeated send within a minute is one send", async (t) => {
  const s = await setup(); t.after(s.stop);
  const r = await s.make("state"); const id = (await s.call("state", "POST", "/schedules", { reportId: r.id, ...daily, to: ["me", "role:district"] })).body.schedule.id;
  const two = await Promise.all([s.call("state", "POST", `/schedules/${id}/test`, {}), s.call("state", "POST", `/schedules/${id}/test`, {})]);
  assert.deepEqual(s.sent.map((m) => m.to), ["state@example.org"]); assert.equal(two.filter((x) => x.body.run.duplicate).length, 1); assert.match(s.sent[0].subject, /^\[Test run\]/);
  assert.equal((await s.call("district", "POST", `/schedules/${id}/test`, {})).status, 404);
  const share = () => s.call("state", "POST", "/shares", { reportId: r.id, channel: "email", to: ["district"] });
  const [a, b] = await Promise.all([share(), share()]); assert.equal(s.sent.length, 2); assert.equal(a.body.share.id, b.body.share.id);
  s.time.at = new Date(+s.time.at + 61000); await share(); assert.equal(s.sent.length, 3);
});
test("no file: the email still goes and says so", async (t) => {
  const s = await setup({ render: async () => { throw new Error("connection refused"); } }); t.after(s.stop);
  const r = await s.make("district"); const x = await s.call("district", "POST", "/shares", { reportId: r.id, channel: "email", to: ["me"] });
  assert.equal(x.body.share.status, "sent"); assert.equal(s.sent[0].attachment, null); assert.match(s.sent[0].text, /could not be made this time, so nothing is attached/); assert.equal(x.body.share.deliveries[0].attachment.attached, false);
});
test("SMS and WhatsApp are previews inside their limits", async (t) => {
  assert.deepEqual([M.smsSize("a".repeat(160)).parts, M.smsSize("a".repeat(161)).parts, M.smsSize("€".repeat(80)).parts, M.smsSize("ẹ".repeat(70)).parts, M.smsSize("ẹ".repeat(71)).parts], [1, 2, 1, 1, 2]);
  const link = `${process.env.SHARE_URL ?? "http://127.0.0.1:8515"}/r/r_12345678`, long = { finding: "Ẹ ".repeat(300), link, facts: [1, 2, 3].map(() => ({ label: "L".repeat(200), shown: "1" })), report: { title: "T".repeat(200) }, area: "Demo", campaign: "C", dataUpTo: "2026-08-31", sender: { label: "S" } };
  const m = M.sms(long); assert.equal(m.size.parts, 1); assert.ok(m.text.includes(link)); assert.equal(m.size.encoding, "standard (GSM-7)");
  const w = M.whatsapp(long); assert.ok(w.size.body <= 1024 && w.size.header <= 60 && w.size.footer <= 60); assert.ok(w.parts.button.text.length <= 25);
  const s = await setup(); t.after(s.stop);
  const r = await s.make("state");
  for (const channel of ["sms", "whatsapp"]) { const x = (await s.call("state", "POST", "/shares", { reportId: r.id, channel, to: ["district"] })).body.share; assert.equal(x.simulated, true); assert.equal(x.notice, "Simulated, not sent"); }
  const box = (await s.call("district", "GET", "/inbox")).body.messages; assert.ok(box.length === 2 && box.every((m) => m.simulated && m.statusLabel === "Simulated, not sent")); assert.equal(s.sent.length, 0);
});
test("partners never see a small count in a message", async (t) => {
  const s = await setup(); t.after(s.stop);
  for (const w of ["Triavizu", "Belozu", "Pluarambo", "Tiny"]) s.data.wards[w][2] = 1; // 4 in the partner's state, 1,000 elsewhere
  const r = await s.make("state", { audience: "partner" }); await s.call("state", "POST", "/shares", { reportId: r.id, channel: "email", to: ["partner"] });
  assert.match(s.sent[0].text, / in Zemebodor: Under 10/); assert.match(s.sent[0].text, /Too few to show/); assert.doesNotMatch(s.sent[0].text, /\b(4|1004|1,004|1000)\b/);
});
test("an area with no records says so, never a reassuring zero", async (t) => {
  const s = await setup(); t.after(s.stop);
  for (const w of ["Triavizu", "Belozu"]) delete s.data.wards[w];
  const r = await s.make("district", { sections: [{ title: "Areas that need a look", show: "kpi", query: { kind: "value", measure: "areas_flagged" } }] });
  await s.call("district", "POST", "/shares", { reportId: r.id, channel: "email", to: ["me"] });
  assert.match(s.sent[0].subject, /^Daily: Nothing recorded yet in Belepim/); assert.match(s.sent[0].text, /Nothing recorded yet in Belepim/);
});
test("emailing or scheduling gives view access; repeats are harmless; the owner can take it back for good", async (t) => {
  const s = await setup(); t.after(s.stop);
  const r = await s.make("state"), read = (who) => s.call(who, "GET", `/reports/${r.id}`), kelodor = ["district", "district-2"];
  const mail = (who, to, note) => s.call(who, "POST", "/shares", { reportId: r.id, channel: "email", to, note });
  assert.equal((await read("district")).status, 404);
  const sent = (await mail("state", ["role:district"])).body.share;
  assert.deepEqual(sent.accessGiven.map((a) => [a.person, a.right, a.isNew]), [["district", "view", true], ["district-2", "view", true]]);
  assert.equal((await read("district")).body.report.right, "view"); assert.equal((await read("supervisor")).status, 404, "nobody else");
  assert.ok((await s.call("district", "GET", `/reports/${r.id}?scoped=1`)).body.scoped.spec.sections[0].query.filters.some((f) => f.value === "Belepim"));
  const log = async () => (await s.call("analyst", "GET", "/audit?action=report.grant")).body.entries;
  assert.deepEqual((await log())[0].detail.with, [{ person: "district" }, { person: "district-2" }]);
  // Giving access on its own, before and after a schedule does: same access, one grant each, an edit right survives
  const access = (await read("state")).body.report.access.with;
  assert.equal((await s.call("state", "PUT", `/reports/${r.id}/access`, { level: "shared", with: [...access, { role: "district", right: "view" }, { person: "district", right: "edit" }] })).status, 200);
  assert.ok((await mail("state", ["role:district"], "again")).body.share.accessGiven.every((a) => !a.isNew)); assert.equal((await log()).length, 1);
  await s.call("state", "POST", "/shares", { reportId: r.id, channel: "app", with: [{ person: "district" }], right: "view" });
  assert.equal((await read("district")).body.report.right, "edit");
  // The owner takes it back
  const plan = (await s.call("district", "POST", "/schedules", { reportId: r.id, ...daily, to: ["me", "supervisor"] })).body.schedule;
  assert.deepEqual(plan.accessGiven.map((a) => [a.person, a.isNew]), [["supervisor", true]]); assert.equal((await read("supervisor")).body.report.right, "view");
  assert.equal((await s.call("district", "DELETE", `/shares/${plan.accessGiven[0].id}`)).status, 403, "only the owner");
  assert.equal((await s.call("state", "DELETE", `/shares/${plan.accessGiven[0].id}`)).status, 200);
  s.sent.length = 0; await s.goto("2026-12-22T06:00:00Z");
  assert.deepEqual(s.sent.map((m) => m.to), ["district@example.org"]); assert.equal((await read("supervisor")).status, 404, "a schedule does not give it back");
  assert.equal((await mail("district", ["supervisor"])).body.error.code, "ACCESS_TAKEN_BACK");
  assert.equal((await mail("state", ["supervisor"])).body.share.accessGiven[0].isNew, true); assert.equal((await read("supervisor")).status, 200);
  assert.equal((await read(kelodor)).status, 200);
});
test("no access from a preview, a refused send or an outside address", async (t) => {
  const s = await setup(); t.after(s.stop);
  const r = await s.make("state"), p = await s.make("state", { audience: "partner" });
  await s.call("state", "POST", "/shares", { reportId: r.id, channel: "sms", to: ["district"] }); assert.equal((await s.call("district", "GET", `/reports/${r.id}`)).status, 404);
  assert.equal((await s.call("state", "POST", "/shares", { reportId: r.id, channel: "email", to: ["district", "partner"] })).status, 422); assert.equal((await s.call("district", "GET", `/reports/${r.id}`)).status, 404);
  const x = (await s.call("state", "POST", "/shares", { reportId: p.id, channel: "email", to: ["someone@example.com", "partner"] })).body.share;
  assert.deepEqual([x.noAccess, x.accessGiven.map((a) => a.person)], [["someone@example.com"], ["partner"]]); assert.equal((await s.call("partner", "GET", `/reports/${p.id}`)).body.report.right, "view");
});

const SITES = { "F1": { at: ["Zemebodor", "Belepim", "Triavizu"], treated: 60 }, "F2": { at: ["Zemebodor", "Belepim", "Belozu"], treated: 90 }, "F3": { at: ["Zemebodor", "Kelodor", "Pluarambo"], treated: 98 } };
const LOW = { state: "Zemebodor", lga: "Belepim", ward: "Triavizu", facility: "F1", cycle: "Cycle 1", issue_theme: "Refusals", issue_place: "F1", issue_finding: "27% (81 of 300); campaign: 2%", issue_next_step: "" };
test("a message leads with the page's own answer, then where to look, then one link of the reader's own", async (t) => {
  const s = await setup(); t.after(s.stop); Object.assign(s.data, { sites: SITES, issues: [LOW] });
  const r = await s.make("state"), send = async (to, channel = "email") => (await s.call("state", "POST", "/shares", { reportId: r.id, channel, to: [to], format: "pdf" })).body.share;
  await send("state"); await send("district");
  assert.equal(s.sent[1].subject, "Daily: Belepim reached 75.0% of its target, whole campaign"); const [st, di] = s.sent.map((m) => m.text.split("\n").filter(Boolean).slice(1)); // after the report's own title
  assert.equal(st[0], "Zemebodor reached 82.7% of its target. It stayed about the same in all three cycles."); assert.match(st[1], /^Look first at Belepim: 75.0% of its target\. F1: refusals\.$/); assert.match(st[2], new RegExp(`^Read the report \\(2 minutes\\): http://127\\.0\\.0\\.1:8518/r/${r.id}\\?v=1&as=state$`));
  assert.match(di[0], /^Belepim reached 75\.0%/); assert.match(di[1], /^Look first at Triavizu: 60\.0%/); assert.ok(di[2].endsWith("?v=1&as=district"));
  for (const m of s.sent) { assert.equal((m.text.match(/http/g) ?? []).length, 1); assert.equal((m.html.match(/<a /g) ?? []).length, 1); }
  const inbox = (await s.call("district", "GET", "/inbox")).body.messages.find((m) => m.channel === "email");
  const { readAt, ...figures } = inbox.figures; assert.ok(readAt);
  assert.deepEqual(figures, { campaign: "SMC 2026", area: "Zemebodor/Belepim", asOf: "2026-08-31", share: 0.75, done: 450, target: 600, first: { area: "Zemebodor/Belepim/Triavizu", share: 0.6 }, version: 1 }); assert.ok(inbox.link.endsWith("?v=1&as=district"));
  const sms = (await send("supervisor", "sms")).deliveries[0]; assert.equal(sms.simulated, true);
  const text = (await s.call("supervisor", "GET", "/inbox")).body.messages.find((m) => m.channel === "sms"); assert.equal(text.size.parts, 1); assert.match(text.text, /^Triavizu reached 60\.0% of its target\./);
  assert.equal((await s.call("state", "GET", `/shares?reportId=${r.id}`)).body.shares[0].figures.area, "Zemebodor", "a sending keeps the sender's own figures");
});
test("figures: kept for app shares, partners' small counts left out, and the owner of a report never reads a wider area's", async (t) => {
  const s = await setup(); t.after(s.stop); Object.assign(s.data, { sites: { ...SITES, F1: { at: ["Zemebodor", "Belepim", "Triavizu"], treated: 1 }, F2: { at: ["Zemebodor", "Belepim", "Belozu"], treated: 0 }, F3: { at: ["Zemebodor", "Kelodor", "Pluarambo"], treated: 1 } }, issues: [LOW] });
  const p = await s.make("state", { audience: "partner" }); await s.call("state", "POST", "/shares", { reportId: p.id, channel: "email", to: ["partner"], format: "pdf" });
  const got = (await s.call("partner", "GET", "/inbox")).body.messages[0]; assert.equal(got.figures.done, null); assert.doesNotMatch(s.sent[0].text, /refused/i); assert.match(s.sent[0].text, /1 minute/);
  const d = await s.make("district"); await s.call("district", "PUT", `/reports/${d.id}/access`, { level: "shared", with: [{ person: "state" }] });
  assert.equal((await s.call("state", "GET", "/inbox")).body.messages[0].figures.area, "Zemebodor");
  assert.equal((await s.call("district", "GET", "/shares")).body.shares[0].figures.area, "Zemebodor/Belepim");
  await s.call("state", "POST", "/shares", { reportId: d.id, channel: "email", to: ["me"], format: "pdf" });
  const seen = (await s.call("district", "GET", `/shares?reportId=${d.id}`)).body.shares.find((x) => x.channel === "email"); assert.equal(seen.figures, null); assert.equal(seen.delivery.deliveries[0].figures, null); assert.equal(seen.delivery.deliveries[0].subject, null);
});
test("when the figures can't be read the message still goes, without them; old links lead to the new page", async (t) => {
  const s = await setup(); t.after(s.stop); const r = await s.make("district");
  await s.call("district", "POST", "/shares", { reportId: r.id, channel: "email", to: ["me", "someone@example.org"], format: "pdf" }).then(async (x) => { if (x.status !== 201) await s.call("district", "POST", "/shares", { reportId: r.id, channel: "email", to: ["me"], format: "pdf" }); });
  assert.equal(s.sent.length, 1); assert.equal((await s.call("district", "GET", "/inbox")).body.messages[0].figures, null);
  const p = await s.make("state", { audience: "partner" }); await s.call("state", "POST", "/shares", { reportId: p.id, channel: "email", to: ["someone@example.org"], format: "pdf" }); assert.doesNotMatch(s.sent[1].text, /http/, "an outside address can't open the page, so it gets no link");
  const old = await fetch(`http://127.0.0.1:${s.app.server.address().port}/r/${r.id}?as=district`, { redirect: "manual" }); assert.equal(old.status, 302); assert.equal(old.headers.get("location"), `${process.env.APP_URL ?? "http://127.0.0.1:8518"}/r/${r.id}?as=district`);
});
test("the policy decides about each kind of file, and hides notes that quote the campaign below national", async (t) => {
  const s = await setup(); t.after(s.stop);
  for (const [who, ok] of [["national", 200], ["state", 200], ["district", 403], ["supervisor", 403], ["partner", 403], ["analyst", 403]]) {
    assert.equal((await s.call(who, "POST", "/export", { spec: s.spec({ audience: "partner" }), format: "superset" })).status, ok, who);
    for (const format of ["pdf", "phone", "message", "checklist"]) assert.equal((await s.call(who, "POST", "/export", { spec: s.spec({ audience: "partner" }), format })).status, 200, `${who} ${format}`);
    assert.equal((await s.call(who, "GET", "/options")).body.formats.includes("superset"), ok === 200);
  }
  const spec = s.spec({ sections: [{ title: "Log", show: "table", query: { kind: "rows", entity: "issues", columns: ["issue_place", "issue_finding"] } }] });
  const cols = async (who) => (await s.call(who, "POST", "/scope", { spec })).body.spec.sections[0].query.columns;
  assert.deepEqual(await cols("national"), ["issue_place", "issue_finding"]); assert.deepEqual(await cols("district"), ["issue_place"]);
  const later = await setup({ dimensions: [{ key: "issue_finding_own" }] }); t.after(later.stop); // the pack's safe version arrives
  assert.deepEqual((await later.call("district", "POST", "/scope", { spec })).body.spec.sections[0].query.columns, ["issue_place", "issue_finding_own"]);
});
const WORD = "XQZINTERNAL", WORDS = new RegExp(WORD);
/** Every place someone can write in a report, unmarked, marked internal, and one part marked for partners. */
const written = () => [
  { title: `${WORD} a`, show: "text", text: `- Children treated: **75,195**. ${WORD}` }, { title: `${WORD} b`, show: "text", text: WORD, internalOnly: true }, { title: `${WORD} c`, show: "text", text: WORD, internalOnly: "false" },
  { title: "Visits", show: "kpi", query: { kind: "value", measure: "tasks" }, internalOnly: true, note: WORD },
  { title: "Successful visits", show: "kpi", query: { kind: "value", measure: "success_rate" }, note: WORD, text: WORD, source: { name: WORD }, why: WORD, conclusion: WORD },
  { title: "For partners", show: "text", text: "OPENWORDS", internalOnly: false },
];
const none = (x, where) => assert.doesNotMatch(typeof x === "string" ? x : JSON.stringify(x), WORDS, where);
test("words not marked for partners reach no partner: page, export, email, SMS, WhatsApp, schedule, preview, template, copy, history", async (t) => {
  const s = await setup(); t.after(s.stop); const o = { audience: "partner", subtitle: WORD, summary: WORD, sections: written() }, spec = s.spec(o);
  for (const who of ["partner", "state"]) for (const format of ["pdf", "docx", "xlsx", "pptx", "message", "phone", "csv", "checklist"]) {
    s.calls.length = 0; assert.equal((await s.call(who, "POST", "/export", { spec, format })).status, 200); none(s.calls, `export ${who} ${format}`); assert.match(JSON.stringify(s.calls), /OPENWORDS/); assert.equal(s.calls[0].spec.sections.length, 2);
  }
  for (const who of ["partner", "state"]) none((await s.call(who, "POST", "/scope", { spec })).body, `scope ${who}`);
  const r = (await s.call("state", "POST", "/reports", { spec, note: WORD })).body.report, id = r.id; assert.match(JSON.stringify(r.spec), WORDS, "its author keeps every word");
  s.calls.length = 0; const share = { reportId: id, to: ["partner"], note: WORD, noteForPartners: false };
  assert.equal((await s.call("state", "POST", "/shares", { ...share, noteForPartners: undefined, channel: "email", format: "pdf" })).body.error.code, "NOTE_FOR_PARTNERS");
  for (const channel of ["email", "sms", "whatsapp"]) { none((await s.call("state", "POST", "/preview", { ...share, channel })).body, `preview ${channel}`); assert.equal((await s.call("state", "POST", "/shares", { ...share, channel, format: "pdf" })).status, 201, channel); }
  await s.call("state", "POST", "/shares", { reportId: id, channel: "app", with: [{ role: "partner" }], note: WORD });
  const { schedule } = (await s.call("state", "POST", "/schedules", { reportId: id, name: WORD, when: { type: "daily", time: "07:00" }, channel: "email", to: ["partner"], format: "pdf" })).body; await s.goto("2026-12-22T06:00:05Z"); assert.ok(schedule);
  assert.equal(s.sent.length, 2); none(s.sent, "email"); none(s.calls, "attached files");
  for (const p of ["/inbox", "/reports", `/reports/${id}`, `/reports/${id}?scoped=1`, `/reports/${id}/versions`, `/reports/${id}/versions/1`, "/shares", "/templates"]) { const x = await s.call("partner", "GET", p); assert.equal(x.status, 200, p); none(x.body, p); }
  s.calls.length = 0; assert.equal((await s.call("partner", "POST", `/reports/${id}/export`, { format: "pdf" })).status, 200); none(s.calls, "saved report");
  const copy = await s.call("partner", "POST", `/reports/${id}/copy`, {}); assert.equal(copy.status, 201); none(copy.body, "partner's copy");
  const inside = await s.make("state", { ...o, audience: "internal" }), made = (await s.call("state", "POST", `/reports/${inside.id}/copy`, { audience: "partner" })).body.report; none(made.spec, "partner version"); assert.match(JSON.stringify(made), /OPENWORDS/); none(made.hidden, "what was left out");
  const tpl = (await s.call("state", "POST", "/templates", { spec })).body.template; await s.call("state", "PUT", `/templates/${tpl.id}/access`, { level: "shared", with: [{ role: "partner" }] });
  for (const [m, p, b] of [["GET", `/templates/${tpl.id}`], ["POST", `/templates/${tpl.id}/use`, { save: true }], ["POST", `/templates/${tpl.id}/copy`, {}]]) { const x = await s.call("partner", m, p, b); assert.ok(x.status < 300, `${p} ${x.status}`); none(x.body, `${m} ${p}`); }
  await s.call("state", "POST", "/shares", { ...share, channel: "email", format: "docx", note: "Written for you.", noteForPartners: true }); assert.match(s.sent.at(-1).text, /Written for you/);
  const staff = (await s.call("state", "POST", "/scope", { spec: { ...spec, audience: "internal" } })).body; assert.match(JSON.stringify(staff), WORDS, "colleagues still get it");
});
test("the data release may have the old notes, the new ones, or both", async (t) => {
  const own = { ...LOW, issue_finding_own: "28% (84 of 300)" }, look = {};
  for (const [name, notes] of [["old", ["issue_finding"]], ["new", ["issue_finding_own"]], ["both", ["issue_finding", "issue_finding_own"]]]) {
    const s = await setup({ dimensions: notes.map((key) => ({ key })) }); t.after(s.stop); Object.assign(s.data, { sites: SITES, issues: [own], notes }); const r = await s.make("national");
    await s.call("national", "POST", "/shares", { reportId: r.id, channel: "email", to: ["national", "state"], format: "pdf" });
    look[name] = s.sent.map((m) => /F1: .*?(27%|28%|refusals\.)/.exec(m.text)?.[1]);
    const cols = async (who, c) => (await s.call(who, "POST", "/scope", { spec: s.spec({ sections: [{ title: "Log", show: "table", query: { kind: "rows", entity: "issues", columns: ["issue_place", c] } }] }) })).body.spec.sections[0].query.columns[1];
    look[name].push(await cols("national", "issue_finding"), await cols("state", "issue_finding"), await cols("national", "issue_finding_own"), await cols("state", "issue_finding_own"));
  }
  const full = "27%", short = "28%", A = "issue_finding", B = "issue_finding_own"; // the wording around it is the page's
  assert.deepEqual(look, { old: [full, "refusals.", A, undefined, A, undefined], new: [short, short, B, B, B, B], both: [full, short, A, B, B, B] });
});
test("numbers are asked for in each person's own name, and one person's answers are never given to another", async (t) => {
  const s = await setup(); t.after(s.stop); const r = await s.make("state"), pairs = () => [...new Set(s.data.asked.map((a) => `${a.role}/${a.person}`))].sort();
  assert.ok(s.data.asked.every((a) => a.role && a.person)); s.data.asked.length = 0;
  for (const who of ["state", "district", ["district", "district-2"]]) await s.call(who, "POST", "/scope", { spec: s.spec() });
  assert.deepEqual(pairs(), ["district/district", "district/district-2", "state/state"]);
  s.data.asked.length = 0; await s.call("state", "POST", "/shares", { reportId: r.id, channel: "email", to: ["supervisor"], format: "pdf" }); assert.deepEqual(pairs(), ["state/state", "supervisor/supervisor"]);
  s.data.asked.length = 0; await s.call("state", "POST", "/schedules", { reportId: r.id, when: { type: "daily", time: "07:00" }, channel: "email", to: ["district"], format: "pdf" }); await s.goto("2026-12-22T06:00:05Z");
  assert.ok(pairs().includes("district/district")); assert.ok(s.data.asked.every((a) => a.url.startsWith(`${process.env.DATA_URL ?? "http://127.0.0.1:8535"}/`)));
});

const DATED = { title: "Coverage by ward", sections: [{ title: "Coverage", show: "kpi", overRange: "dates", query: { kind: "value", measure: "success_rate", time: { from: "2026-07-03T00:00:00Z", to: "2026-07-06T00:00:00.000Z" } } }] };
const JULY = { "2026-07-03": 6, "2026-07-04": 6, "2026-07-05": 6 };
test("a report about certain dates says so: title, finding and dates in the subject, never the whole campaign's answer", async (t) => {
  const s = await setup(); t.after(s.stop); Object.assign(s.data, { sites: SITES, issues: [LOW] }); s.data.arrived = JULY; const r = await s.make("state", DATED);
  await s.call("state", "POST", "/shares", { reportId: r.id, channel: "email", to: ["district"], format: "pdf", note: "Please look at  this today." });
  const m = s.sent[0]; assert.equal(m.subject, "Coverage by ward: Belepim reached 75.0% of its target from 3 to 5 July 2026");
  const lines = m.text.split("\n").filter(Boolean); assert.deepEqual(lines.slice(0, 4), ["Coverage by ward, Belepim, 3 to 5 July 2026", "Belepim reached 75.0% of its target from 3 to 5 July 2026: 150 of 200.", "Look first at Triavizu: 60.0% of its target in these dates, 40 still to reach.", "State programme manager, Zemebodor says: Please look at this today."]);
  assert.doesNotMatch(m.text, /cycle|27%/); const f = (await s.call("district", "GET", "/inbox")).body.messages.find((x) => x.channel === "email"); assert.deepEqual([f.figures.from, f.figures.to, f.figures.share, f.dates], ["2026-07-03", "2026-07-05", 0.75, "3 to 5 July 2026"]);
});
test("a link keeps showing the version that was sent, and the present one is there to ask for", async (t) => {
  const s = await setup(); t.after(s.stop); const r = await s.make("state"), get = async (who, q = "") => (await s.call(who, "GET", `/reports/${r.id}${q}`)).body.report;
  await s.call("state", "POST", "/shares", { reportId: r.id, channel: "email", to: ["district"], format: "pdf" });
  assert.deepEqual((await get("state")).sent, { people: 1, versions: [1] });
  s.time.at = new Date(+s.time.at + 1000); await s.call("state", "PUT", `/reports/${r.id}`, { spec: s.spec({ title: "Changed" }), baseVersion: 1 });
  const v = await get("district"); assert.deepEqual([v.title, v.version, v.sentVersion, v.newerVersion.version], ["Daily", 1, 1, 2]); assert.equal((await get("district", "?version=latest")).title, "Changed"); assert.equal((await get("district", "?version=1&scoped=1")).title, "Daily"); assert.equal((await get("state")).title, "Changed");
  const box = async () => (await s.call("district", "GET", "/inbox")).body.messages[0]; assert.ok((await box()).newerVersion); assert.match((await box()).link, /\?v=1&/);
  s.time.at = new Date(+s.time.at + 1000); await s.call("state", "POST", "/shares", { reportId: r.id, channel: "app", with: [{ person: "district" }] }); assert.equal((await get("district")).title, "Changed", "shared again: the present version");
  assert.equal((await s.call("district", "GET", `/reports/${r.id}?version=9`)).status, 404); assert.equal((await s.call("district", "GET", `/reports/${r.id}?version=x`)).status, 422);
  // An internal version never opens for a partner, even by number.
  const p = await s.make("state"); await s.call("state", "PUT", `/reports/${p.id}`, { spec: s.spec({ audience: "partner" }), baseVersion: 1 }); await s.call("state", "POST", "/shares", { reportId: p.id, channel: "email", to: ["partner"], format: "pdf" });
  assert.equal((await s.call("partner", "GET", `/reports/${p.id}?version=1`)).status, 404); assert.equal((await s.call("partner", "GET", `/reports/${p.id}`)).status, 200);
});
test("without its file it never just says sent, and trying again reaches only those who missed it, with the same version", async (t) => {
  let broken = true, made = 0; const s = await setup({ render: async () => { made++; if (broken) throw new Error("down"); return { bytes: Buffer.from("%PDF"), type: "application/pdf" }; } }); t.after(s.stop);
  const r = await s.make("state"), one = (await s.call("state", "POST", "/shares", { reportId: r.id, channel: "email", to: ["state", "district"], format: "pdf" })).body.share;
  assert.equal(one.summary, "Sent, but without the PDF."); assert.equal(one.withoutFile.length, 2); assert.equal(one.canTryAgain, true); assert.equal(made, 4, "each file is tried twice"); assert.equal(s.sent.length, 2);
  await s.call("state", "PUT", `/reports/${r.id}`, { spec: s.spec({ title: "Changed" }), baseVersion: 1 }); broken = false;
  assert.equal((await s.call("district", "POST", `/runs/${one.runId}/try-again`, {})).status, 404);
  const two = (await s.call("state", "POST", `/runs/${one.runId}/try-again`, {})).body.share; assert.deepEqual([two.summary, two.canTryAgain, two.version, two.readers], ["Sent.", false, 1, 2]); assert.ok(s.sent[3].attachment); assert.match(s.sent[3].subject, /^Daily/);
  assert.equal((await s.call("state", "POST", `/runs/${one.runId}/try-again`, {})).body.error.code, "NOTHING_MISSING");
  broken = true; await s.call("state", "POST", "/schedules", { reportId: r.id, name: "Morning", when: { type: "daily", time: "07:00" }, channel: "email", to: ["me"], format: "pdf" }); await s.goto("2026-12-22T06:00:05Z");
  assert.match((await s.call("state", "GET", "/inbox")).body.messages[0].subject + (await s.call("state", "GET", "/inbox")).body.messages[1].subject, /Sent, but without its file: "Morning"/);
});
test("people can be chosen by name: only those this person may send to, nobody chosen in advance", async (t) => {
  const s = await setup(); t.after(s.stop); const list = async (who, id, more = "") => (await s.call(who, "GET", `/people?reportId=${id}${more}`)).body;
  const r = await s.make("district"), l = await list("district", r.id); assert.deepEqual(l.selected, []); assert.ok(l.people.every((p) => p.label && p.area.label && p.roleLabel)); const ids = l.people.map((p) => p.id);
  assert.ok(ids.includes("supervisor") && !ids.includes("district") && !ids.includes("partner") && !ids.includes("district-2") && !ids.includes("supervisor-2") && !ids.includes("state-2"));
  assert.deepEqual(l.groups.find((g) => g.key === "role:supervisor").people, ["supervisor"]); assert.equal((await s.call("district", "POST", "/shares", { reportId: r.id, channel: "email", to: ["supervisor", "state"], format: "pdf" })).body.share.readers, 2);
  const sv = await s.make("supervisor"); assert.deepEqual((await list("supervisor", sv.id, "&for=schedule")).people, []); assert.equal((await s.call("partner", "GET", `/people?reportId=${r.id}`)).status, 404);
});
test("every week on a day, about the last days with data, with a message", async (t) => {
  const s = await setup(); t.after(s.stop); Object.assign(s.data, { sites: SITES }); const r = await s.make("state", DATED), when = { type: "weekly", weekday: "Monday", time: "07:00", range: { last: 3 }, endsOn: "2027-01-04" };
  assert.equal((await s.call("state", "POST", "/schedules", { reportId: r.id, when: { ...when, weekday: "someday" }, channel: "email", to: ["me"] })).body.error.code, "WEEKDAY");
  const made = (await s.call("state", "POST", "/schedules", { reportId: r.id, when, channel: "email", to: ["me"], format: "pdf", note: "For Monday's meeting" })).body.schedule;
  assert.match(made.plain, /^Every Monday at 07:00, Lagos time, about the last 3 days with data, until 4 January 2027$/); assert.deepEqual(made.nextRuns.map((x) => x.slice(0, 10)), ["2026-12-28", "2027-01-04"]);
  await s.goto("2026-12-27T06:00:05Z"); assert.equal(s.sent.length, 0); await s.goto("2026-12-28T06:00:05Z"); assert.equal(s.sent.length, 1);
  assert.match(s.sent[0].subject, /from 29 to 31 August 2026, whole|from 29 to 31 August 2026$/); assert.match(s.sent[0].text, /For Monday's meeting/); assert.deepEqual(s.calls[0].spec.sections[0].query.time, { from: "2026-08-29T00:00:00Z", to: "2026-09-01T00:00:00Z" });
});

const morning = { type: "daily", time: "07:00" }, plan = (s, who, id, more = {}) => s.call(who, "POST", "/schedules", { reportId: id, name: "Morning", when: morning, channel: "email", to: ["me", "district"], format: "pdf", ...more });
test("no records for the chosen dates: a scheduled report waits, the owner is told once, others get theirs, and it goes out when the data is in", async (t) => {
  const s = await setup(); t.after(s.stop); s.data.sites = SITES; const r = await s.make("state", DATED);
  s.data.arrived = (f) => f.some((x) => x.value === "Belepim") ? { "2026-07-02": 6 } : JULY; // nothing from Belepim for these dates yet
  assert.match((await plan(s, "state", r.id)).body.schedule.ifNoRecords, /every hour until 22:00/);
  await s.goto("2026-12-22T06:00:05Z"); assert.deepEqual(s.sent.map((m) => m.to), ["state@example.org"]);
  const run = async () => (await s.call("state", "GET", "/schedules")).body.schedules[0].lastRun, told = async () => (await s.call("state", "GET", "/inbox")).body.messages.filter((m) => /^No records yet: "Morning"/.test(m.subject));
  assert.match((await run()).summary, /^Waiting for data\. No records yet for 3 to 5 July 2026 from Belepim; last data 2 July 2026, 7 to 8 pm\./); assert.deepEqual((await run()).waitingFor.map((x) => x.id), ["district"]);
  assert.match((await told())[0].text, /has not been sent to District data officer, Belepim\. We try again every hour until 22:00/);
  await s.goto("2026-12-22T06:30:00Z"); assert.equal((await run()).attempts, 1, "not before the hour"); for (const h of ["07", "08", "09", "10", "11"]) await s.goto(`2026-12-22T${h}:00:06Z`); // more waits than there are tries for a failure
  assert.equal(s.sent.length, 1); assert.equal((await told()).length, 1, "told once"); assert.equal((await run()).status, "running");
  s.data.arrived = JULY; s.time.at = new Date("2026-12-22T12:00:07Z"); await s.fresh(); await s.app.engine.tick();
  assert.deepEqual(s.sent.map((m) => m.to), ["state@example.org", "district@example.org"]); assert.match(s.sent[1].subject, /Belepim reached 75\.0%/); assert.ok(s.sent[1].attachment); assert.deepEqual([(await run()).status, (await run()).summary], ["sent", "Sent."]);
});
test("still nothing at the end of the day: only a short note, never to partners, and never a report about a gap", async (t) => {
  const s = await setup(); t.after(s.stop); s.data.sites = SITES; s.data.arrived = { "2026-07-02": 6 }; s.data.planned = {};
  const own = await s.make("state", DATED); await plan(s, "state", own.id, { name: "Own", when: { ...morning, waitUntil: "08:30" } });
  await s.goto("2026-12-22T06:00:05Z"); assert.equal(s.sent.length, 0); await s.goto("2026-12-22T07:00:06Z"); assert.equal(s.sent.length, 0); await s.goto("2026-12-22T07:30:06Z"); // 08:30 in Lagos
  assert.deepEqual(s.sent.map((m) => [m.to, Boolean(m.attachment)]), [["state@example.org", false], ["district@example.org", false]]); assert.match(s.sent[0].subject, /^Coverage by ward: No records yet for 3 to 5 July 2026 from Zemebodor; last data 2 July 2026, 7 to 8 pm$/); assert.doesNotMatch(s.sent[0].text.replace(/https?:\S+/g, ""), /gap|% of its target|\b0\b/);
  for (let h = 8; h < 21; h++) await s.goto(`2026-12-22T${String(h).padStart(2, "0")}:00:07Z`); await s.goto("2026-12-22T21:00:08Z"); // 22:00 in Lagos
  assert.equal(s.sent.length, 2);
  const box = (await s.call("state", "GET", "/inbox")).body.messages.map((m) => `${m.subject} ${m.text}`); assert.ok(box.some((x) => /no records: "Own".*2 people got a short note/.test(x)));
  assert.match((await s.call("state", "GET", "/schedules")).body.schedules.find((x) => x.name === "Own").lastRun.summary, /only a short note/);
  assert.equal((await s.call("state", "POST", "/schedules", { reportId: own.id, when: { ...morning, waitUntil: "06:00" }, channel: "email", to: ["me"] })).body.error.code, "WAIT_UNTIL");
  // A partner version is about the whole campaign, so its gap is a campaign with nothing in yet.
  const z = await setup(); t.after(z.stop); z.data.sites = SITES; z.data.arrived = {}; z.data.planned = { "2026-07-03": 5 }; const r = await z.make("state", { ...DATED, audience: "partner" }); await plan(z, "state", r.id, { to: ["partner"] });
  await z.goto("2026-12-22T06:00:05Z"); for (let h = 7; h < 21; h++) await z.goto(`2026-12-22T${String(h).padStart(2, "0")}:00:07Z`); await z.goto("2026-12-22T21:00:08Z");
  assert.equal(z.sent.length, 0, "nothing to the partner"); assert.equal((await z.call("partner", "GET", "/inbox")).body.messages.filter((m) => m.channel === "email").length, 0);
  assert.ok((await z.call("state", "GET", "/inbox")).body.messages.some((m) => /Not sent today, no records: "Morning".*Nobody was told, because it was for partners/.test(`${m.subject} ${m.text}`)));
});
test("the time of the last record is on the campaign's clock, not in UTC", async () => {
  const { onTheClock } = await import("../reading.mjs");
  assert.deepEqual([["2026-08-31T18:00", "Africa/Lagos"], ["2026-08-31T23:00", "Africa/Lagos"], ["2026-08-31T18:00", "Africa/Monrovia"], ["2026-08-31", "Africa/Lagos"], [null]].map((x) => onTheClock(...x)), ["2026-08-31T19:00", "2026-09-01T00:00", "2026-08-31T18:00", "2026-08-31", null]);
});
test("on demand it always goes, whatever the time, and says how new the data is", async (t) => {
  const s = await setup(); t.after(s.stop); s.data.sites = SITES; s.data.arrived = { "2026-07-02": 6 }; const r = await s.make("state", DATED);
  const x = (await s.call("state", "POST", "/shares", { reportId: r.id, channel: "email", to: ["me", "district"], format: "pdf" })).body.share; assert.deepEqual([x.status, s.sent.length, Boolean(s.sent[1].attachment)], ["sent", 2, true]);
  assert.match(s.sent[1].text, /No records yet for 3 to 5 July 2026 from Belepim; last data 2 July 2026, 7 to 8 pm\./);
  const id = (await plan(s, "state", r.id, { to: ["me"] })).body.schedule.id; assert.equal((await s.call("state", "POST", `/schedules/${id}/test`, {})).body.run.status, "sent", "trying a schedule is on demand");
  s.data.arrived = JULY; await s.fresh(); for (const channel of ["email", "sms", "whatsapp"]) { const { preview } = (await s.call("state", "POST", "/preview", { reportId: r.id, channel, to: ["me"] })).body; assert.match(preview.text, channel === "sms" ? /Data to 5 Jul, 7 to 8 pm\./ : /Data up to 5 July 2026, 7 to 8 pm\./, channel); if (channel === "sms") assert.equal(preview.size.parts, 1); }
});
test("only part of the data is in: it goes, and the first line says so", async (t) => {
  const s = await setup(); t.after(s.stop); s.data.sites = SITES; const r = await s.make("state", DATED), p = await s.make("state", { ...DATED, audience: "partner" });
  s.data.arrived = { "2026-07-03": 9, "2026-07-04": 12, "2026-07-05": 3 }; await plan(s, "state", r.id, { to: ["me"] }); await plan(s, "state", p.id, { to: ["partner"] }); await s.goto("2026-12-22T06:00:05Z");
  const [mine, theirs] = ["state", "partner"].map((w) => s.sent.find((m) => m.to.startsWith(w))); assert.match(mine.subject, /\(not all data is in\)$/); assert.equal(mine.text.split("\n").filter(Boolean)[1], "Not all data is in: 3 health facilities have reported for 5 July 2026, 12 did the day before.");
  assert.match(theirs.text, /Not all data is in yet for 5 July 2026\./); assert.doesNotMatch(theirs.text, /health facilities have/);
  s.data.arrived = { "2026-07-03": 9, "2026-07-04": 9 }; s.data.planned = { "2026-07-03": 5, "2026-07-04": 5, "2026-07-05": 5 }; await s.fresh();
  assert.match((await s.call("state", "POST", "/preview", { reportId: r.id, channel: "email", to: ["me"] })).body.preview.text, /Not all data is in: nothing yet for 5 July 2026\./);
});
test("a target of 0 or none is \"no target set\", never a gap", async (t) => {
  const s = await setup(); t.after(s.stop); s.data.sites = Object.fromEntries(Object.entries(SITES).map(([k, f]) => [k, { ...f, target: 0 }])); s.data.arrived = JULY; const r = await s.make("state", DATED);
  await s.call("state", "POST", "/shares", { reportId: r.id, channel: "email", to: ["me"], format: "pdf" }); assert.match(s.sent[0].text, /No target set for Zemebodor from 3 to 5 July 2026: 248 treatments given/); assert.doesNotMatch(s.sent[0].text, /%|gap/);
});
test("alerts: places without records are an alert of their own, once, and never \"below\"", async (t) => {
  const s = await setup(); t.after(s.stop); const r = await s.make("state"), when = { type: "condition", time: "07:00", condition: { measure: "success_rate", per: "ward", op: "below", value: 0.8 } }; s.data.wards.Belozu = ["Zemebodor|Belepim", 0, 0]; for (const w of ["Triavizu", "Pluarambo", "Tiny"]) s.data.wards[w][1] = .95;
  await plan(s, "state", r.id, { when, to: ["me"] }); await s.goto("2026-12-22T06:00:05Z"); assert.equal(s.sent.length, 0, "0% of nothing is not low");
  s.data.silent = [{ group: "Belozu", value: 90, values: { records: null } }, { group: "Triavizu", value: 90, values: { records: 80 } }];
  await s.goto("2026-12-23T06:00:05Z"); assert.equal(s.sent.length, 1); assert.match(s.sent[0].subject, /No records yet from 1 ward: Belozu ward/); assert.doesNotMatch(s.sent[0].text, /went below/); await s.goto("2026-12-24T06:00:05Z"); assert.equal(s.sent.length, 1, "the same place isn't news");
});
test("a report about two districts is about those two, for everyone; someone from elsewhere isn't sent it", async (t) => {
  const s = await setup(); t.after(s.stop); s.data.sites = { ...SITES, F4: { at: ["Zemebodor", "Other", "Far"], treated: 10 } }; const lga = [{ dimension: "lga", op: "in", value: ["Belepim", "Kelodor"] }];
  const r = await s.make("state", { title: "Two districts", sections: [{ title: "By district", show: "table", query: { kind: "breakdown", dimension: "ward", measure: "success_rate", filters: lga } }] });
  await s.call("state", "POST", "/shares", { reportId: r.id, channel: "email", to: ["me", "district"], format: "pdf" });
  assert.equal(s.sent[0].subject, "Two districts: Belepim and Kelodor reached 82.7% of their target, whole campaign"); assert.match(s.sent[0].text, /^Two districts, Belepim and Kelodor, whole campaign/); assert.match(s.sent[1].subject, /Belepim reached 75\.0%/);
  assert.match(s.calls[0].spec.subtitle, /Only Belepim and Kelodor/); assert.ok(s.calls[0].spec.filters.some((f) => f.dimension === "lga" && f.op === "in"));
  const k = await s.make("state", { title: "Kelodor", sections: [{ title: "By ward", show: "table", query: { kind: "breakdown", dimension: "ward", measure: "success_rate", filters: [{ dimension: "lga", op: "eq", value: "Kelodor" }] } }] });
  const no = await s.call("state", "POST", "/preview", { reportId: k.id, channel: "email", to: ["district"] }); assert.deepEqual([no.status, no.body.error.code], [422, "NOT_IN_REPORT"]);
  const x = (await s.call("state", "POST", "/shares", { reportId: k.id, channel: "email", to: ["role:district"], format: "pdf" })).body.share; assert.deepEqual(x.leftOut.map((l) => l.id), ["district"]); assert.match(x.summary, /was left out: This report is about Kelodor\. Belepim is not part of it\.$/);
  assert.deepEqual((await s.call("state", "GET", `/people?reportId=${k.id}`)).body.people.filter((p) => p.role === "district").map((p) => [p.id, p.inReport]), [["district", false], ["district-2", true]]);
});
test("a place with no part in the campaign isn't sent an empty report", async (t) => {
  const s = await setup(); t.after(s.stop); s.data.sites = SITES; const r = await s.make("national"); s.data.arrived = (f) => f.some((x) => x.value === "Kelerizu") ? {} : JULY; s.data.planned = (f) => f.some((x) => x.value === "Kelerizu") ? {} : JULY;
  const x = (await s.call("national", "POST", "/shares", { reportId: r.id, channel: "email", to: ["role:state"], format: "pdf" })).body.share; assert.deepEqual(s.sent.map((m) => m.to), ["state@example.org"]); assert.match(x.leftOut[0].why, /Kelerizu has no part in SMC 2026/);
});
test("every month, on a day or the last one, until the end date", async (t) => {
  const s = await setup(); t.after(s.stop); const r = await s.make("state"), check = async (when) => (await s.call("state", "POST", "/schedules/check", { reportId: r.id, when: { type: "monthly", time: "07:00", endsOn: "2027-01-08", ...when } })).body;
  assert.deepEqual((await check({ monthDay: "last" })).nextRuns.map((x) => x.slice(0, 10)), ["2026-12-31"]); assert.match((await check({ monthDay: 5 })).plain, /^On day 5 of each month at 07:00, Lagos time, until 8 January 2027$/); assert.deepEqual((await check({ monthDay: 5 })).nextRuns.map((x) => x.slice(0, 10)), ["2027-01-05"]);
  assert.equal((await check({ monthDay: 32 })).error.code, "MONTH_DAY"); assert.ok(fits({ type: "monthly", monthDay: 31 }, "2027-02-28") && !fits({ type: "monthly", monthDay: 31 }, "2027-02-27") && fits({ type: "monthly", monthDay: 31 }, "2027-01-31"));
});
test("an email with only the link: no file is made, the message is whole, and an outside address is refused", async (t) => {
  const s = await setup(); t.after(s.stop); s.data.sites = SITES; const r = await s.make("state"), p = await s.make("state", { audience: "partner" });
  const x = (await s.call("state", "POST", "/shares", { reportId: r.id, channel: "email", to: ["district"], format: "link" })).body.share; assert.deepEqual([x.summary, x.canTryAgain, x.deliveries[0].attachment.linkOnly, s.calls.length, s.sent[0].attachment], ["Sent.", false, true, 0, null]);
  assert.match(s.sent[0].text, /Belepim reached 75\.0%[\s\S]*Read the report[^\n]*\/r\/[\s\S]*No file is attached\. The link opens the report with what you may see\.[\s\S]*Data up to 31 August 2026, 7 to 8 pm/);
  assert.match((await s.call("state", "POST", "/preview", { reportId: r.id, channel: "email", to: ["me"], format: "link" })).body.preview.text, /No file is attached/);
  assert.equal((await s.call("state", "POST", "/shares", { reportId: p.id, channel: "email", to: ["someone@example.com"], format: "link" })).body.error.code, "LINK_NEEDS_SIGN_IN");
  await plan(s, "state", r.id, { to: ["me"], format: "link" }); await s.goto("2026-12-22T06:00:05Z"); assert.equal(s.sent.length, 2); assert.equal(s.calls.length, 0);
});
test("each channel has its own format; one that isn't connected is refused with the reason, and can still be previewed", async (t) => {
  const s = await setup({ connected: ["email"] }); t.after(s.stop); const r = await s.make("state"), at = { reportId: r.id, when: morning, to: ["me"] };
  for (const b of [{ channel: "whatsapp" }, { channels: [{ channel: "email", format: "link" }, { channel: "sms" }] }]) { const x = (await s.call("state", "POST", "/schedules", { ...at, ...b })).body.error; assert.equal(x.code, "CHANNEL_NOT_CONNECTED"); assert.match(x.message, /(WhatsApp|SMS) is not connected/); }
  assert.equal((await s.call("state", "POST", "/shares", { reportId: r.id, channel: "sms", to: ["me"] })).body.error.code, "CHANNEL_NOT_CONNECTED"); assert.match((await s.call("state", "POST", "/preview", { reportId: r.id, channel: "whatsapp", to: ["me"], format: "pdf" })).body.preview.notice, /not connected/);
  assert.deepEqual((await s.call("state", "GET", "/options")).body.channels.map((c) => [c.key, c.connected]), [["email", true], ["whatsapp", false], ["sms", false]]);
  const o = await setup(); t.after(o.stop); const q = await o.make("state"), all = [{ channel: "email", format: "docx" }, { channel: "whatsapp", format: "pdf" }, { channel: "sms" }];
  const made = (await o.call("state", "POST", "/schedules", { ...at, reportId: q.id, channels: all })).body.schedule; assert.deepEqual(made.channels, [{ channel: "email", format: "docx" }, { channel: "whatsapp", format: "pdf" }, { channel: "sms", format: "line" }]);
  await o.goto("2026-12-22T06:00:05Z"); const got = (await o.call("state", "GET", "/inbox")).body.messages; assert.deepEqual(got.map((m) => m.channel).sort(), ["email", "sms", "whatsapp"]); assert.equal(o.calls[0].format, "docx"); assert.match(got.find((m) => m.channel === "whatsapp").text, /^\[PDF\] Daily\.pdf/); assert.equal(got.find((m) => m.channel === "sms").size.parts, 1);
  assert.equal((await o.call("state", "PATCH", `/schedules/${made.id}`, { channels: [{ channel: "email" }, { channel: "email" }] })).body.error.code, "CHANNEL"); assert.deepEqual((await o.call("state", "PATCH", `/schedules/${made.id}`, { active: false })).body.schedule.channels.length, 3);
});
test("people for a report that isn't saved yet follow the same rules as for a saved one", async (t) => {
  const s = await setup(); t.after(s.stop); const r = await s.make("district"), q = await s.make("state", { audience: "partner" }), ids = async (w, x) => (await s.call(w, "GET", `/people?${x}`)).body.people.map((p) => p.id);
  assert.deepEqual(await ids("district", "audience=internal&for=schedule"), await ids("district", `reportId=${r.id}&for=schedule`)); assert.deepEqual(await ids("state", "audience=partner"), await ids("state", `reportId=${q.id}`)); assert.ok((await ids("state", "audience=partner")).includes("partner") && !(await ids("state", "audience=internal")).includes("partner"));
  assert.equal((await s.call("state", "GET", "/people?audience=public")).status, 422);
});
test("places without records come first, then the most still to reach", async (t) => {
  const s = await setup(); t.after(s.stop); s.data.arrived = JULY; const F = (d, w, treated) => ({ at: ["Zemebodor", d, w], treated }); s.data.sites = { A: F("Belepim", "Triavizu", 50), B: F("Kelodor", "Pluarambo", 60), C: { ...F("Quiet", "Q", 0), records: 0, target: 30 } }; const r = await s.make("state", DATED);
  assert.match((await s.call("state", "POST", "/preview", { reportId: r.id, channel: "email", to: ["me"] })).body.preview.text, /Look first at Quiet: no records yet for these dates\./);
});
test("a catalogue field we don't know stays on the template, and the anomaly sentence too; a partner version gets neither", async (t) => {
  const s = await setup(); t.after(s.stop); const sec = (title, more) => ({ title, availability: "now", show: "kpi", query: { kind: "value", measure: "tasks" }, ...more }), text = { title: "Before you read this", show: "text", text: "A result is a reason to ask.", query: {}, availability: "now" };
  const report = (key) => ({ key, title: key, campaignTypes: ["SMC"], sections: [sec("Visits", { sentence: { unit: "rounds" }, opens: { report: "x" }, dropZeros: true, columnLabels: { a: "A" }, brandNew: 7, replay: "day" }), text, { ...text, title: "Conclusion", text: "Written by the team from the tables above." }] });
  syncTemplates(s.app.store, { reports: [report("daily-x"), report("partner-x")] }); const of = async (id) => (await s.call("national", "GET", `/templates/${id}`)).body.template.spec.sections, d = await of("t_daily-x"), p = await of("t_partner-x");
  assert.deepEqual(d.map((x) => x.title), ["Visits", "Before you read this"]); assert.deepEqual([d[0].sentence, d[0].opens, d[0].dropZeros, d[0].columnLabels, d[0].brandNew, d[0].replay], [{ unit: "rounds" }, { report: "x" }, true, { a: "A" }, 7, undefined]);
  assert.equal(p[0].dropZeros, true); assert.deepEqual([p[0].sentence, p[0].opens, p[0].brandNew], [undefined, undefined, undefined]); assert.doesNotMatch(JSON.stringify(p), /reason to ask/);
});
test("a partner's file keeps a typed title only after a yes, and only for that title", async (t) => {
  const s = await setup(); t.after(s.stop); const c = (m, p, b) => s.call("state", m, p, b), sections = (await s.make("state", { audience: "partner" })).spec.sections, spec = { title: "Our campaign", campaign: "SMC 2026", audience: "partner", filters: [], sections };
  const a = (await c("POST", "/reports", { spec: { ...spec, titleForPartners: true } })).body.report; assert.equal(a.spec.titleForPartners, undefined, "a mark nobody answered for");
  const b = (await c("PUT", `/reports/${a.id}`, { spec, baseVersion: 1, titleForPartners: true })).body.report; assert.equal(b.spec.titleForPartners, true);
  await c("POST", "/shares", { reportId: a.id, channel: "email", to: ["partner"], format: "pdf" }); assert.equal(s.calls.at(-1).spec.titleForPartners, true, "it reaches the export service");
  await s.call("state", "POST", "/export", { spec: b.spec }); assert.equal(s.calls.at(-1).spec.titleForPartners, true); await s.call("state", "POST", "/export", { spec: { ...b.spec, title: "Another" } }); assert.equal(s.calls.at(-1).spec.titleForPartners, undefined);
  assert.equal((await c("POST", `/reports/${a.id}/copy`, {})).body.report.spec.titleForPartners, undefined);
  const same = (await c("PUT", `/reports/${a.id}`, { spec: b.spec, baseVersion: 2 })).body.report; assert.equal(same.spec.titleForPartners, true);
  const other = (await c("PUT", `/reports/${a.id}`, { spec: { ...b.spec, title: "New words" }, baseVersion: 3 })).body.report; assert.equal(other.spec.titleForPartners, undefined);
  assert.equal((await c("PUT", `/reports/${a.id}`, { spec: { ...spec, title: "75,195 treated" }, baseVersion: 4, titleForPartners: true })).body.error.code, "TITLE_HAS_NUMBER"); assert.equal((await c("PUT", `/reports/${a.id}`, { spec, baseVersion: 4, titleForPartners: "yes" })).body.error.code, "TITLE_FOR_PARTNERS");
});
test("the real export call: 401 and 503 give no file and the right advice, and an email says why", async (t) => {
  const { createServer } = await import("node:http"), { makeRender } = await import("../app.mjs"); let status = 503, asked = 0;
  const srv = createServer((q, r) => { asked++; q.resume(); r.writeHead(status, { "content-type": "application/json" }); r.end('{"error":"x","message":"y"}'); }).listen(0, "127.0.0.1"); await new Promise((ok) => srv.once("listening", ok)); t.after(() => srv.close());
  const s = await setup({ render: makeRender(`http://127.0.0.1:${srv.address().port}`) }); t.after(s.stop); const r = await s.make("state");
  const down = await s.call("state", "POST", `/reports/${r.id}/export`, { format: "pdf" }); assert.deepEqual([down.status, down.body.error.code], [503, "DATA_UNAVAILABLE"]); assert.match(down.body.error.message, /no file was made/);
  const x = (await s.call("state", "POST", "/shares", { reportId: r.id, channel: "email", to: ["me"], format: "pdf" })).body.share; assert.deepEqual([x.summary, x.canTryAgain, s.sent.at(-1).attachment], ["Sent, but without the PDF.", true, null]); assert.match(s.sent.at(-1).text, /the data could not be reached/);
  status = 401; asked = 0; assert.equal((await s.call("state", "POST", `/reports/${r.id}/export`, { format: "pdf" })).body.error.code, "EXPORT_DOWN"); await s.call("state", "POST", "/shares", { reportId: r.id, channel: "email", to: ["me"], format: "docx" }); assert.equal(asked, 2, "a refused sign-in isn't tried twice");
});
test("a partner never sees a typed title without its author's yes: not in a list, page, message, file, file name or activity", async (t) => {
  const s = await setup(); t.after(s.stop); const W = "ZQTITLE", r = await s.make("state", { audience: "partner", title: `${W} so far` }), i = await s.make("state", { title: `${W} inside` }); const { shares } = (await s.call("state", "POST", `/shares`, { reportId: r.id, channel: "app", with: [{ role: "partner" }], right: "view" })).body; assert.ok(shares);
  await s.call("state", "POST", "/shares", { reportId: r.id, channel: "email", to: ["partner"], format: "pdf" }); await s.call("partner", "GET", `/reports/${i.id}`);
  const seen = []; for (const p of ["/reports", `/reports?q=${W}`, `/reports/${r.id}`, `/reports/${r.id}/versions`, `/reports/${r.id}/versions/1`, "/inbox", "/shares", "/audit"]) seen.push([p, JSON.stringify((await s.call("partner", "GET", p)).body)]);
  for (const channel of ["email", "whatsapp", "sms"]) seen.push([channel, JSON.stringify((await s.call("state", "POST", "/preview", { reportId: r.id, channel, to: ["partner"], format: "pdf" })).body)]);
  const m = s.sent.at(-1); seen.push(["email sent", m.subject + m.text + m.html + m.attachment.name], ["file", JSON.stringify(s.calls.at(-1).spec)]);
  for (const [where, x] of seen) assert.ok(!x.includes(W), `${where}: ${x.slice(Math.max(0, x.indexOf(W) - 120), x.indexOf(W) + 40)}`); assert.match(m.subject, /^Campaign report: /); assert.equal(m.attachment.name, "Campaign-report.pdf");
  assert.ok(!JSON.stringify((await (async () => { await s.call("district", "GET", `/reports/${i.id}`); return s.call("district", "GET", "/audit"); })()).body).includes(W), "a refused address doesn't tell its title");
  assert.match(JSON.stringify((await s.call("state", "GET", `/reports/${r.id}`)).body), new RegExp(W)); assert.match(s.calls.length ? (await s.call("state", "GET", "/shares")).text ?? JSON.stringify((await s.call("state", "GET", "/shares")).body) : "", new RegExp(W));
  await s.call("state", "PUT", `/reports/${r.id}`, { baseVersion: 1, spec: (await s.call("state", "GET", `/reports/${r.id}`)).body.report.spec, titleForPartners: true }); await s.call("state", "POST", "/shares", { reportId: r.id, channel: "email", to: ["partner"], format: "pdf" });
  assert.match(s.sent.at(-1).subject, /^ZQTITLE so far: /); assert.equal((await s.call("partner", "GET", `/reports/${r.id}`)).body.report.title, `${W} so far`);
});
test("typed section titles reach partners only after one yes to the listed titles, the same in page, message and file", async (t) => {
  const s = await setup(); t.after(s.stop); const c = async (m, p, b, w = "state") => (await s.call(w, m, p, b)).body, value = (title, x = {}) => ({ title, show: "kpi", query: { kind: "value", measure: "tasks" }, ...x });
  const spec = { title: "Our words", campaign: "SMC 2026", audience: "partner", filters: [], sections: [value("ZQONE so far"), { title: "ZQTWO", show: "bar", query: { kind: "breakdown", measure: "tasks", dimension: "lga" } }, value("Marked by hand", { internalOnly: false })] };
  const asks = await c("POST", "/partner-titles", { spec }); assert.deepEqual(asks.titles.map((x) => x.title), ["Our words", "ZQONE so far", "ZQTWO"]); assert.match(asks.question, /Is that all right/); assert.match(asks.titles[2].instead, / by (LGA|lga)/);
  const r = (await c("POST", "/reports", { spec: { ...spec, titlesForPartners: ["ZQTWO"] } })).report; assert.equal(r.titlesToConfirm.titles.length, 3, "a list inside the spec is no answer"); await c("POST", "/shares", { reportId: r.id, channel: "email", to: ["partner"], format: "pdf" });
  const all = async () => JSON.stringify([await c("GET", `/reports/${r.id}`, undefined, "partner"), await c("GET", `/reports/${r.id}/versions/1`, undefined, "partner"), await c("POST", "/preview", { reportId: r.id, channel: "email", to: ["partner"] }), s.sent.at(-1).text, s.sent.at(-1).html, s.calls.at(-1).spec]);
  assert.doesNotMatch(await all(), /ZQ/); const page = (await c("GET", `/reports/${r.id}`, undefined, "partner")).report.spec.sections.map((x) => x.title), file = s.calls.at(-1).spec.sections; assert.deepEqual(file.map((x) => x.title), page); assert.equal(page[2], "Marked by hand"); assert.ok(file.every((x) => x.internalOnly === false && !x.note));
  assert.deepEqual((await c("GET", `/reports/${r.id}`)).report.spec.sections.map((x) => [x.title, x.internalOnly]), [["ZQONE so far", undefined], ["ZQTWO", undefined], ["Marked by hand", false]], "the author's own report is as they wrote it");
  const put = (v, b) => c("PUT", `/reports/${r.id}`, { baseVersion: v, spec, ...b }); await put(1, { titleForPartners: true }); await c("POST", "/shares", { reportId: r.id, channel: "email", to: ["partner"], format: "pdf" }); assert.equal(s.calls.at(-1).spec.title, "Our words"); assert.doesNotMatch(JSON.stringify(s.calls.at(-1).spec), /ZQ/, "a yes to the report's title says nothing about the parts");
  await put(2, { titlesForPartners: ["Our words", "ZQTWO"] }); await c("POST", "/shares", { reportId: r.id, channel: "email", to: ["partner"], format: "pdf" }); const x = s.calls.at(-1).spec; assert.equal(x.title, "Our words"); assert.equal(x.sections[1].title, "ZQTWO"); assert.doesNotMatch(x.sections[0].title, /ZQ/); assert.equal((await c("GET", `/reports/${r.id}`, undefined, "partner")).report.spec.sections[1].title, "ZQTWO");
  const same = (await put(3, {})).report; assert.deepEqual(same.spec.titlesForPartners, ["ZQTWO"]); assert.deepEqual(same.titlesToConfirm.titles.map((y) => y.title), ["ZQONE so far"]); assert.equal((await put(4, { titlesForPartners: [] })).report.spec.titlesForPartners, undefined); assert.equal((await put(5, { titlesForPartners: "yes" })).error.code, "TITLE_FOR_PARTNERS");
});
test("the inbox is looked up at its own address, and people still get the link they can open", async (t) => {
  const { createServer } = await import("node:http"), { makeMailer } = await import("../mail.mjs"); let asked = ""; const srv = createServer((q, r) => { asked = q.url; r.end(JSON.stringify({ messages: [{ MessageID: "a@b", ID: "x1" }] })); }).listen(0, "127.0.0.1"); await new Promise((ok) => srv.once("listening", ok)); t.after(() => srv.close());
  const m = makeMailer({ api: `http://127.0.0.1:${srv.address().port}/` }); assert.equal(await m.find("a@b"), "x1"); assert.match(asked, /^\/api\/v1\/search/); assert.equal(m.inbox, process.env.INBOX_URL ?? "http://127.0.0.1:8516");
});
test("a section title with a figure never reaches partners, whatever the author says; dates and cycles do", async (t) => {
  const { holdsFigure } = await import("../policy.mjs");
  for (const x of ["ZQ reached 84%", "4 deaths", "Deaths: 4", "Cycle 3: 4 deaths", "Cycle 34", "Cycle 3%", "Cycles 1 and 5 deaths", "3 may have died", "May 4 deaths", "3 July: 7 refused", "July 2026: 2 deaths", "Children of 3 to 11 months", "2026.5", "④ deaths", "½ treated", "٤ deaths", "Cycle 3.5", "In 7 of 9 districts"]) assert.ok(holdsFigure(x), x);
  for (const x of ["Treated by district", "Cycle 3", "Coverage in cycle 2, by district", "Cycle 1 to cycle 3", "Cycles 1 to 3", "Refusals, cycles 1 and 2", "3 to 5 July 2026", "Treated on 31 August 2026", "28 July to 2 August 2026", "July 2026", "July 3, 2026", "Coverage on 2026-07-03", "SMC 2026", "3rd July"]) assert.ok(!holdsFigure(x), x);
  const s = await setup(); t.after(s.stop); const c = async (m, p, b, w = "state") => (await s.call(w, m, p, b)).body, value = (title, x = {}) => ({ title, show: "kpi", query: { kind: "value", measure: "tasks" }, ...x });
  const spec = { title: "Our words", campaign: "SMC 2026", audience: "partner", filters: [], sections: [value("ZQ 4 deaths"), value("ZQ 7 refused", { internalOnly: false }), value("Visits in cycle 3")] }, r = (await c("POST", "/reports", { spec })).report;
  assert.deepEqual(r.titlesToConfirm.notShown.map((x) => x.title), ["ZQ 4 deaths", "ZQ 7 refused"]); assert.match(r.titlesToConfirm.notShown[0].why, /number in it/); assert.deepEqual(r.titlesToConfirm.titles.map((x) => x.title), ["Our words", "Visits in cycle 3"]);
  const no = await c("PUT", `/reports/${r.id}`, { baseVersion: 1, spec, titlesForPartners: ["ZQ 4 deaths"] }); assert.deepEqual([no.error.code, no.error.title], ["TITLE_HAS_NUMBER", "ZQ 4 deaths"]);
  await c("PUT", `/reports/${r.id}`, { baseVersion: 1, spec, titlesForPartners: ["Our words", "Visits in cycle 3"] }); await c("POST", "/shares", { reportId: r.id, channel: "email", to: ["partner"], format: "pdf" });
  const all = JSON.stringify([await c("GET", `/reports/${r.id}`, undefined, "partner"), s.sent.at(-1).text, s.sent.at(-1).html, s.calls.at(-1).spec]); assert.doesNotMatch(all, /ZQ/); assert.match(all, /Visits in cycle 3/);
  const { forFile } = await import("../engine.mjs"); assert.deepEqual(forFile({ forPartner: true, limits: [], spec: { subtitle: "", sections: [{ data: { rows: [] }, internalOnly: false }, { query: { kind: "value" } }] } }, "*").sections.map((x) => x.internalOnly), [true, false]);
});

test("a partner version has no days: whole campaign everywhere, and it says so", async (t) => {
  const s = await setup(); t.after(s.stop);
  const time = { from: "2026-08-29T00:00:00.000Z", to: "2026-09-01T00:00:00.000Z" }, range = { from: "2026-08-29", to: "2026-08-31" }, sections = [{ title: "Visits", show: "kpi", query: { kind: "value", measure: "tasks", time } }, { title: "By LGA", show: "table", query: { kind: "breakdown", dimension: "lga", measure: "tasks", time } }];
  const r = await s.make("state", { audience: "partner", range, sections }), inner = await s.make("state", { range, sections });
  await s.call("state", "PUT", `/reports/${r.id}/access`, { level: "shared", with: [{ role: "partner" }] });
  for (const who of ["partner", "state"]) {
    const { spec, notes } = (await s.call(who, "GET", `/reports/${r.id}?scoped=1`)).body.scoped;
    assert.equal(spec.sections.length, 2, who); assert.ok(!spec.range && spec.sections.every((x) => !x.query.time), who); assert.ok(notes.some((n) => /cover the whole campaign, .*not single days/.test(n)), who);
    assert.equal((await s.call(who, "POST", `/reports/${r.id}/export`, { format: "pdf" })).status, 200);
  }
  assert.ok(s.calls.every((c) => !c.spec.range && !JSON.stringify(c.spec).includes("2026-08-29")));
  const inside = (await s.call("state", "GET", `/reports/${inner.id}?scoped=1`)).body.scoped; assert.deepEqual([inside.spec.range, inside.spec.sections[0].query.time], [range, time], "internal reports keep their dates");
  const p = (await s.call("state", "POST", "/preview", { reportId: r.id, channel: "email", to: ["partner"], range: { last: 3 } })).body.preview; assert.match(p.subject, /whole campaign/); assert.doesNotMatch(p.text, /Nothing recorded|29 to 31|No part/);
  const when = { type: "daily", time: "07:00", range: { last: 3 } }, plan = (x) => s.call("state", "POST", "/schedules", { reportId: x.id, when, channel: "email", to: ["me"] });
  const a = (await plan(r)).body.schedule, b = (await plan(inner)).body.schedule; assert.match(a.plain, /about the whole campaign, because partners' figures have no days/); assert.ok(!a.when.range); assert.match(b.plain, /the last 3 days with data/);
  assert.equal((await s.call("state", "POST", "/schedules", { reportId: r.id, when: { ...when, type: "condition", condition: { measure: "success_rate", per: "lga", op: "below", value: 0.5 } }, channel: "email", to: ["me"] })).body.error.code, "NO_DAYS_FOR_PARTNERS");
  await s.call("state", "DELETE", `/reports/${r.id}`); assert.deepEqual((await s.call("state", "GET", "/schedules")).body.schedules.map((x) => x.id), [b.id], "a deleted report takes its schedules along");
});

test("the data's time is the hour of the last visit, in the same words as in the files", async () => {
  const { niceTime, onTheClock } = await import("../reading.mjs"), at = (utc) => `Data up to ${niceTime(onTheClock(utc, "Africa/Lagos"))}`;
  assert.equal(at("2026-08-31T16:00"), "Data up to 31 August 2026, 5 to 6 pm"); assert.equal(at("2026-08-31T10:00"), "Data up to 31 August 2026, 11 am to 12 pm"); assert.equal(at("2026-08-31T11:00"), "Data up to 31 August 2026, 12 to 1 pm"); assert.equal(at("2026-08-31T22:00"), "Data up to 31 August 2026, 11 pm to 12 am");
  assert.equal(niceTime("2026-08-31"), "31 August 2026", "a day without an hour stays a day");
});
test("a partner's message names the day of the last visit, never its hour", async (t) => {
  const s = await setup(); t.after(s.stop); s.data.sites = SITES; const p = await s.make("state", { audience: "partner" });
  await s.call("state", "POST", "/shares", { reportId: p.id, channel: "email", to: ["partner", "me"], format: "pdf" }); const got = s.sent.find((m) => m.to === "partner@example.org"); assert.ok(got);
  for (const m of [got.text, got.html]) { assert.match(m, /Data up to 31 August 2026\./); assert.doesNotMatch(m, /\d ?(am|pm)\b/); }
  for (const channel of ["sms", "whatsapp"]) { await s.call("state", "POST", "/shares", { reportId: p.id, channel, to: ["partner"] }); } const { messages } = (await s.call("partner", "GET", "/inbox")).body; assert.equal(messages.length, 3); for (const m of messages) assert.doesNotMatch(m.text, /\d ?(am|pm)\b/);
});
