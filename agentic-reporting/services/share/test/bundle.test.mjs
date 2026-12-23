// Several files in one email, and plans that run once.
import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { sheetRows } from "../sheets.mjs";
import { setup } from "./helpers.mjs";

/** An Excel file as far as counting goes: sheets with this many rows each. */
function book(...sheets) {
  const parts = [], list = []; let at = 0;
  for (const [i, n] of sheets.entries()) {
    const name = Buffer.from(`xl/worksheets/sheet${i + 1}.xml`), data = deflateRawSync(Buffer.from(`<worksheet><rowBreaks/>${'<row r="1"><c/></row>'.repeat(n)}</worksheet>`));
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50); l.writeUInt16LE(8, 8); l.writeUInt32LE(data.length, 18); l.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50); c.writeUInt16LE(8, 10); c.writeUInt32LE(data.length, 20); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(at, 42);
    parts.push(l, name, data); list.push(c, name); at += 30 + name.length + data.length;
  }
  const dir = Buffer.concat(list), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50); e.writeUInt16LE(sheets.length, 10); e.writeUInt32LE(dir.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, e]);
}
const TYPES = { pdf: "application/pdf", docx: "application/word", xlsx: "application/excel" }, ALL = ["pdf", "docx", "xlsx", "link"];
/** `make[format]` gives the bytes or throws. */
const files = (make = {}) => { const calls = []; return { calls, render: async (r) => { calls.push(structuredClone({ format: r.format, spec: r.spec, role: r.who.role })); const m = make[r.format]; return { bytes: m ? m() : r.format === "xlsx" ? book(5, 7) : Buffer.from(`${r.format} file`), type: TYPES[r.format] }; } }; };
const names = (m) => (m.attachment?.files ?? []).map((f) => f.name.split(".").at(-1));
const send = (s, who, id, more = {}) => s.call(who, "POST", "/shares", { reportId: id, channel: "email", to: ["me"], formats: ALL, ...more });
const plan = (s, who, id, more = {}) => s.call(who, "POST", "/schedules", { reportId: id, name: "Morning", when: { type: "daily", time: "07:00" }, channel: "email", to: ["me"], formats: ALL, ...more });
const once = (date, time = "10:00", x = {}) => ({ type: "once", date, time, ...x });

test("rows are counted in the file itself", () => {
  assert.equal(sheetRows(book(5, 7)), 12); assert.equal(sheetRows(book(20001)), 20001); assert.equal(sheetRows(book(9000), 1000), Infinity); assert.throws(() => sheetRows(Buffer.from("no zip")), /not an Excel/);
});
test("the page can ask whether this service can do it", async (t) => {
  const s = await setup(); t.after(s.stop);
  assert.deepEqual((await s.call("state", "GET", "/options")).body.sending, { together: ALL, maxMegabytes: 10, excelRows: 20000, once: true, drafts: true });
});
test("one email carries several files, each person's own, from the same narrowed report", async (t) => {
  const f = files(), s = await setup({ render: f.render }); t.after(s.stop); const r = await s.make("district");
  const x = (await send(s, "district", r.id, { to: ["me", "supervisor"] })).body.share; assert.equal(x.summary, "Sent.");
  assert.equal(s.sent.length, 2); for (const m of s.sent) { assert.deepEqual(names(m), ["pdf", "docx", "xlsx"]); assert.match(m.text, /Read the report[^\n]*\/r\//); assert.match(m.text, /Attached: [^\n]*\.pdf, [^\n]*\.docx and [^\n]*\.xlsx/); }
  for (const role of ["district", "supervisor"]) { const [a, b, c] = f.calls.filter((y) => y.role === role); assert.deepEqual([a.format, b.format, c.format], ["pdf", "docx", "xlsx"]); assert.deepEqual(b.spec, a.spec); assert.deepEqual(c.spec, a.spec); }
  assert.ok(f.calls.filter((y) => y.role === "supervisor").every((y) => JSON.stringify(y.spec).includes("Triavizu"))); assert.ok(!f.calls.filter((y) => y.role === "district").some((y) => JSON.stringify(y.spec).includes("Triavizu")));
  const a = x.deliveries[0].attachment; assert.equal(a.attached, true); assert.deepEqual(a.files.map((y) => [y.format, y.attached]), [["pdf", true], ["docx", true], ["xlsx", true]]); assert.equal(a.bytes, a.files.reduce((n, y) => n + y.bytes, 0));
  assert.equal((await send(s, "district", r.id, { to: ["me", "supervisor"] })).body.share.duplicate, true); assert.equal((await send(s, "district", r.id, { to: ["me", "supervisor"], formats: ["pdf", "docx"] })).body.share.duplicate, false);
});
test("too big together: only the link goes, and the email says so", async (t) => {
  const f = files({ pdf: () => Buffer.alloc(600), docx: () => Buffer.alloc(500) }), s = await setup({ render: f.render, together: { formats: ALL, bytes: 1000, excelRows: 20000 } }); t.after(s.stop);
  const r = await s.make("state"), x = (await send(s, "state", r.id, { formats: ["pdf", "docx"] })).body.share;
  assert.equal(s.sent[0].attachment, null); assert.match(s.sent[0].text, /Read the report[^\n]*\/r\/[\s\S]*No file is attached: together they are larger than/); assert.equal(x.deliveries[0].attachment.attached, false); assert.equal(x.canTryAgain, false); assert.ok(x.deliveries[0].attachment.files.every((y) => !y.attached && y.why));
  const p = await s.make("state", { audience: "partner" }); await send(s, "state", p.id, { formats: ["pdf", "docx"], to: ["someone@example.com"] }); assert.match(s.sent[1].text, /larger than[\s\S]*Ask .* for the report/); assert.doesNotMatch(s.sent[1].text, /\/r\//);
  const big = await setup({ render: async (q) => { if (q.format === "xlsx") throw Object.assign(new Error("too big"), { status: 413 }); return { bytes: Buffer.from("x"), type: "x" }; } }); t.after(big.stop);
  const r2 = await big.make("state"); await send(big, "state", r2.id); assert.equal(big.sent[0].attachment, null); assert.match(big.sent[0].text, /larger than 10 MB/);
});
test("Excel with too many rows is left out and the others go; a file that can't be made can be tried again", async (t) => {
  const f = files({ xlsx: () => book(15000, 5001) }), s = await setup({ render: f.render }); t.after(s.stop); const r = await s.make("state");
  const x = (await send(s, "state", r.id)).body.share; assert.deepEqual(names(s.sent[0]), ["pdf", "docx"]); assert.match(s.sent[0].text, /The Excel file is left out: it has more than 20,000 rows/); assert.equal(x.summary, "Sent."); assert.equal(x.canTryAgain, false); assert.match(x.deliveries[0].attachment.files[2].why, /20,000 rows/);
  const only = (await send(s, "state", r.id, { formats: ["xlsx"] })).body.share; assert.equal(only.deliveries[0].attachment.attached, false, "the limit counts for Excel alone in the new form, too");
  const odd = await setup({ render: files({ xlsx: () => Buffer.from("no zip") }).render }); t.after(odd.stop); await send(odd, "state", (await odd.make("state")).id); assert.deepEqual(names(odd.sent[0]), ["pdf", "docx"]);
  let broken = true; const g = files({ docx: () => { if (broken) throw new Error("down"); return Buffer.from("w"); } }), u = await setup({ render: g.render }); t.after(u.stop); const q = await u.make("state");
  const y = (await send(u, "state", q.id)).body.share; assert.deepEqual(names(u.sent[0]), ["pdf", "xlsx"]); assert.equal(y.summary, "Sent, but without the Word file."); assert.equal(y.canTryAgain, true); broken = false;
  const z = (await u.call("state", "POST", `/runs/${y.runId}/try-again`, {})).body.share; assert.equal(z.summary, "Sent."); assert.deepEqual(names(u.sent[1]), ["pdf", "docx", "xlsx"]); assert.equal((await u.call("state", "POST", `/runs/${y.runId}/try-again`, {})).body.error.code, "NOTHING_MISSING");
});
test("what may be together, and an old plan with one file stays as it is", async (t) => {
  const s = await setup({ render: files().render }); t.after(s.stop); const r = await s.make("state");
  for (const formats of [[], ["pdf", "pdf"], ["pdf", "csv"], ["pdf", "exe"], ["exe"], "pdf", [null]]) assert.equal((await send(s, "state", r.id, { formats })).body.error.code, "FORMAT", JSON.stringify(formats));
  const row = (id) => s.app.db.get("SELECT format, rule FROM schedules WHERE id = ?", id), a = (await plan(s, "state", r.id, { formats: undefined, format: "pdf" })).body.schedule, b = (await plan(s, "state", r.id, { formats: ["pdf", "link"] })).body.schedule, was = row(a.id); assert.equal((await s.call("state", "PATCH", `/schedules/${a.id}`, { formats: ["pdf"] })).status, 200); assert.deepEqual(row(a.id), was); assert.doesNotMatch(was.rule, /formats/); assert.match(row(b.id).rule, /"formats":\["pdf"\]/); assert.deepEqual([a.format, a.formats, b.formats], ["pdf", ["pdf"], ["pdf"]]);
  assert.equal((await plan(s, "state", r.id, { formats: ["link"] })).body.schedule.format, "link"); assert.deepEqual((await plan(s, "state", r.id, { formats: ["pptx"] })).body.schedule.formats, ["pptx"]);
  const w = (await s.call("state", "POST", "/schedules", { reportId: r.id, when: { type: "daily", time: "07:00" }, channel: "whatsapp", to: ["me"], formats: ["pdf"] })).body.schedule; assert.deepEqual([w.format, w.formats, w.simulated], ["pdf", ["pdf"], true]);
  const pv = (await s.call("state", "POST", "/preview", { reportId: r.id, channel: "email", to: ["me"], formats: ALL })).body.preview; assert.match(pv.text, /PDF, Word and Excel files will be attached/); assert.equal(s.sent.length, 0);
});
test("plans that exist come back as they were, and saving them unchanged changes nothing", async (t) => {
  const s = await setup({ render: files().render }); t.after(s.stop); const r = await s.make("state"), row = (id) => { const { rule, ...x } = s.app.db.get("SELECT * FROM schedules WHERE id = ?", id); return { ...x, rule: JSON.parse(rule) }; };
  for (const more of [{ formats: undefined, format: "pdf", when: { type: "daily", time: "07:00", range: { last: 3 } } }, { formats: undefined, format: "docx", to: ["me", "district"], note: "Hello", when: { type: "weekly", weekday: "monday", time: "08:00" } }, { formats: undefined, format: undefined, channel: "whatsapp" }, {}, { when: once("2026-12-23"), to: ["me", "district"] }]) {
    const { schedule: a } = (await plan(s, "state", r.id, more)).body, was = row(a.id), save = async (b) => { const x = await s.call("state", "PATCH", `/schedules/${a.id}`, b); assert.equal(x.status, 200, JSON.stringify(x.body)); return x.body.schedule; };
    const b = await save({ name: a.name, when: a.when, channel: a.channel, format: a.format, formats: a.formats, to: a.to.map((x) => x.key) }); assert.deepEqual(row(a.id), was); assert.equal(b.nextRunAt, a.nextRunAt);
    await save({ active: false }); assert.deepEqual(row(a.id), { ...was, active: 0, next_run_at: null }); const c = await save({ active: true }); assert.deepEqual(row(a.id), was); assert.deepEqual(c.formats, a.formats);
  }
});
test("once: at its day and time, with its own dates, and never again", async (t) => {
  const f = files(), s = await setup({ render: f.render }); t.after(s.stop); const r = await s.make("state"), when = once("2026-12-23", "10:00", { range: { from: "2026-08-30", to: "2026-08-31" } });
  const c = (await s.call("state", "POST", "/schedules/check", { reportId: r.id, when, to: ["me"] })).body; assert.deepEqual(c.nextRuns, ["2026-12-23T09:00:00.000Z"]); assert.equal(c.plain, "Once, on 23 December 2026 at 10:00, Lagos time, about 30 to 31 August 2026");
  const a = (await plan(s, "state", r.id, { when })).body.schedule; assert.deepEqual([a.status, a.finished, a.nextRunAt, a.when.type, a.when.date, a.when.range], ["planned", false, "2026-12-23T09:00:00.000Z", "once", "2026-12-23", when.range]);
  const see = async () => (await s.call("state", "GET", "/schedules")).body.schedules.find((x) => x.id === a.id);
  await s.call("state", "POST", `/schedules/${a.id}/test`, {}); assert.equal((await see()).status, "planned", "a test isn't its run"); s.sent.length = 0; f.calls.length = 0;
  await s.goto("2026-12-23T08:59:00Z"); assert.equal(s.sent.length, 0); await s.goto("2026-12-23T09:00:05Z"); assert.equal(s.sent.length, 1); assert.deepEqual(names(s.sent[0]), ["pdf", "docx", "xlsx"]); assert.match(s.sent[0].text, /30 (to|and) 31 August 2026/); for (const x of f.calls) assert.match(JSON.stringify(x.spec), /2026-08-30.*2026-(08-31|09-01)/);
  const d = await see(); assert.deepEqual([d.status, d.finished, d.nextRunAt, d.nextRuns], ["sent", true, null, []]); assert.ok(d.lastRun.finishedAt);
  for (const at of ["2026-12-23T09:01:00Z", "2026-12-24T09:00:05Z", "2027-01-05T09:00:05Z"]) await s.goto(at); assert.equal(s.sent.length, 1);
  for (const b of [{ active: true }, { name: "x" }, { when: once("2027-01-06") }]) { const x = await s.call("state", "PATCH", `/schedules/${a.id}`, b); assert.deepEqual([x.status, x.body.error.code], [409, "FINISHED"]); }
  assert.equal((await s.call("state", "DELETE", `/schedules/${a.id}`)).status, 200); assert.equal(await see(), undefined);
});
test("once: a restart in the middle, two workers and a long outage", async (t) => {
  const a = await setup({ render: files().render }); t.after(a.stop); const r = await a.make("district"), id = (await plan(a, "district", r.id, { when: once("2026-12-23"), to: ["me", "supervisor"] })).body.schedule.id;
  let n = 0; const send0 = a.mailer.send; a.mailer.send = async function (m) { if (++n === 2) throw new Error("stopped here"); return send0.call(this, m); };
  await a.goto("2026-12-23T09:00:05Z"); assert.equal(a.sent.length, 1); assert.equal((await a.call("district", "GET", "/schedules")).body.schedules[0].status, "sending");
  a.app.db.run("UPDATE messages SET status = 'sending'"); a.app.db.run("UPDATE runs SET retry_at = NULL"); // as a stop in the middle leaves it
  const b = await setup({ dbPath: join(a.dir, "t.db"), mailer: a.mailer, render: files().render }); t.after(b.stop); a.time.at = new Date("2026-12-23T09:00:40Z");
  await b.goto("2026-12-23T09:00:40Z"); await a.app.engine.tick(); await b.goto("2026-12-23T09:10:00Z"); await a.goto("2026-12-23T09:10:00Z"); assert.deepEqual(a.sent.map((m) => m.to).sort(), ["district@example.org", "supervisor@example.org"]);
  assert.equal(a.app.db.get("SELECT count(*) AS n FROM runs WHERE schedule_id = ?", id).n, 1); assert.equal((await b.call("district", "GET", "/schedules")).body.schedules[0].status, "sent");
  const late = (await plan(a, "district", r.id, { when: once("2026-12-24"), name: "Late" })).body.schedule; a.sent.length = 0; await a.goto("2026-12-24T20:00:00Z"); assert.equal(a.sent.length, 0);
  const x = (await a.call("district", "GET", "/schedules")).body.schedules.find((y) => y.id === late.id); assert.deepEqual([x.status, x.finished], ["not_sent", true]); assert.match(x.lastRun.reason, /too late/); assert.match(JSON.stringify((await a.call("district", "GET", "/inbox")).body), /planned for one time/);
});
test("once: what is refused, and how a pause ends", async (t) => {
  const s = await setup({ render: files().render }); t.after(s.stop); const r = await s.make("state"), code = async (when, more) => (await plan(s, "state", r.id, { when, ...more })).body.error?.code;
  assert.deepEqual([await code(once("2026-12-22", "05:59")), await code(once("2026-02-30")), await code(once(undefined)), await code(once("2026-12-23", "25:00")), await code(once("2027-02-01"))], ["PASSED", "DATE", "DATE", "TIME", "ENDS_ON"]);
  for (const range of [{ from: "2026-07-06", to: "2026-07-02" }, { from: "2026-07-02" }, { from: "2026-13-01", to: "2026-13-02" }, { from: "2026-12-24", to: "2026-12-25" }]) assert.equal(await code(once("2026-12-23", "10:00", { range })), "RANGE", JSON.stringify(range));
  assert.equal(await code({ type: "daily", time: "07:00", range: { from: "2026-07-02", to: "2026-07-06" } }), "RANGE", "fixed dates are only for once");
  const a = (await plan(s, "state", r.id, { when: once("2026-12-23") })).body.schedule; await s.call("state", "PATCH", `/schedules/${a.id}`, { active: false }); await s.goto("2026-12-23T10:00:00Z"); assert.equal(s.sent.length, 0);
  assert.equal((await s.call("state", "PATCH", `/schedules/${a.id}`, { active: true })).body.error.code, "PASSED"); const b = (await s.call("state", "PATCH", `/schedules/${a.id}`, { active: true, when: once("2026-12-24") })).body.schedule; assert.deepEqual([b.status, b.nextRunAt, b.formats], ["planned", "2026-12-24T09:00:00.000Z", ["pdf", "docx", "xlsx"]]);
  for (const when of [once("2026-12-24"), { type: "daily", time: "07:00" }]) { const x = await s.call("state", "POST", "/schedules/check", { reportId: r.id, when, to: ["someone@example.net"] }); assert.deepEqual([x.status, x.body.error.code], [422, "ADDRESS_NOT_ALLOWED"]); assert.ok(x.body.error.message.length > 20); }
});
test("a draft sends nothing and opens nothing until it is switched on", async (t) => {
  const s = await setup({ render: files().render }); t.after(s.stop); const r = await s.make("state"), opens = async () => (await s.call("district", "GET", `/reports/${r.id}`)).status;
  const a = (await plan(s, "state", r.id, { active: false, to: ["me", "district"], when: once("2026-12-23") })).body; assert.deepEqual([a.schedule.status, a.schedule.draft, a.schedule.nextRunAt, a.schedule.active, a.schedule.accessGiven, "draft" in a.schedule.when], ["paused", true, null, false, [], false]); assert.equal(await opens(), 404);
  const patch = async (b) => (await s.call("state", "PATCH", `/schedules/${a.schedule.id}`, b)).body; await s.goto("2026-12-23T10:00:00Z"); assert.equal(s.sent.length, 0);
  assert.equal((await patch({ name: "New", when: a.schedule.when })).schedule.draft, true, "a draft can be edited after its time"); assert.equal(await opens(), 404); assert.equal((await patch({ active: true })).error.code, "PASSED");
  const b = await patch({ active: true, when: once("2026-12-24") }); assert.deepEqual([b.schedule.status, b.schedule.draft], ["planned", false]); assert.equal(await opens(), 200); await s.goto("2026-12-24T09:00:05Z"); assert.equal(s.sent.length, 2);
});
test("partner versions: the same narrowed report for every file, whole campaign, and a partner's right to a file counts", async (t) => {
  const f = files(), s = await setup({ render: f.render }); t.after(s.stop); const p = await s.make("state", { audience: "partner", sections: [{ title: "Visits", show: "kpi", query: { kind: "value", measure: "tasks" }, internalOnly: false }, { title: "Secret", show: "text", text: "internal words 4711", internalOnly: true }] });
  const a = (await plan(s, "state", p.id, { when: once("2026-12-23", "10:00", { range: { from: "2026-07-02", to: "2026-07-06" } }), to: ["partner"] })).body.schedule; assert.match(a.plain, /whole campaign, because partners' figures have no days/); assert.equal(a.when.range, undefined);
  await s.goto("2026-12-23T09:00:05Z"); assert.equal(s.sent.length, 1); const specs = f.calls.map((x) => x.spec); assert.ok(specs.length >= 1); for (const x of specs) { assert.deepEqual(x, specs[0]); assert.doesNotMatch(JSON.stringify(x), /4711|2026-07-02/); }
  const d = (await s.call("state", "GET", "/schedules")).body.schedules[0].lastRun.deliveries[0]; for (const x of d.attachment.files) if (!x.attached) assert.match(x.why, /not open to your role/); assert.doesNotMatch(s.sent[0].text, /4711/);
});
test("send now takes dates, too", async (t) => {
  const f = files(), s = await setup({ render: f.render }); t.after(s.stop); const r = await s.make("state"); await send(s, "state", r.id, { range: { from: "2026-07-02", to: "2026-07-06" } }); assert.match(s.sent[0].text, /2 to 6 July 2026/); assert.match(JSON.stringify(f.calls[0].spec), /2026-07-02/);
  assert.equal((await send(s, "state", r.id)).body.share.duplicate, false); assert.equal((await send(s, "state", r.id, { range: { from: "x" } })).body.error.code, "RANGE");
});
