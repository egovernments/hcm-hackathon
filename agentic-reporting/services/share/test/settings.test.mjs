// The sharing service without the files that decide dates and partner rights: it doesn't start, and while it runs the last whole ones stay in use.
import assert from "node:assert/strict"; import test from "node:test"; import { spawnSync } from "node:child_process"; import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
import { makeLens } from "../lens.mjs"; import * as P from "../policy.mjs"; import { setup } from "./helpers.mjs";
const dir = realpathSync(mkdtempSync(join(tmpdir(), "share-settings-"))), here = new URL("..", import.meta.url).pathname;
test("its date is the data's own, read from the data server's file, and stands nowhere else", () => { assert.equal(makeLens({ cataloguePath: "/none" }).now, "2026-09-01T00:00:00Z"); assert.doesNotMatch(readFileSync(join(here, "lens.mjs"), "utf8"), /"20\d\d-\d\d-\d\dT/); });
test("it doesn't start without the catalogue, and opens nothing", () => {
  // A copy of its own in a temporary folder: only the two files that start it, and the reader of settings.
  const own = join(dir, "services/share"); mkdirSync(own, { recursive: true }); mkdirSync(join(dir, "app/catalogue"), { recursive: true }); cpSync(join(here, "../../app/catalogue/settings.mjs"), join(dir, "app/catalogue/settings.mjs")); cpSync(join(here, "server.mjs"), join(own, "server.mjs"));
  writeFileSync(join(own, "app.mjs"), 'export const makeApp = async () => { console.log("opened"); return { start: async () => () => {} }; };');
  const r = spawnSync(process.execPath, [join(own, "server.mjs")], { encoding: "utf8", timeout: 20000 }); assert.equal(r.status, 1); assert.doesNotMatch(r.stdout, /opened/); assert.match(r.stderr, /^The sharing service does not start: .*catalogue\.json is missing/);
});
const daily = { when: { type: "daily", time: "07:00" }, channel: "email" };
/** Whichever way the catalogue breaks. `null` stands for: the file is gone. */
const BROKEN = [null, "", "{ half", "[]", "null", "{}", '{"measures":[]}'];
test("the catalogue breaks while it runs: our own roles keep their reports, and partners get nothing, not even what was there before", async (t) => {
  t.mock.method(console, "error", () => {}); const s = await setup(); t.after(s.stop); const file = join(s.dir, "catalogue.json"); assert.ok(realpathSync(file).startsWith(realpathSync(tmpdir()) + "/"), "a file of this test's own"); const said = () => console.error.mock.calls.map((c) => c.arguments[0]);
  const whole = readFileSync(file, "utf8"), own = await s.make("state"), theirs = await s.make("state", { audience: "partner" }); assert.equal((await s.call("state", "POST", "/shares", { reportId: theirs.id, channel: "email", to: ["partner"] })).status, 201);
  const get = (who, path, method = "GET", body) => s.call(who, method, path, body), pdf = (who, r) => get(who, `/reports/${r.id}/export`, "POST", { format: "pdf" }), parts = async (who, r) => (await get(who, `/reports/${r.id}`)).body.report?.spec.sections.length;
  const before = { own: await parts("state", own), theirs: await parts("partner", theirs), templates: (await get("national", "/templates?official=1")).body.templates.length }; assert.ok(before.own && before.theirs); assert.equal((await pdf("partner", theirs)).status, 200);
  for (const [n, text] of BROKEN.entries()) {
    if (text === null) unlinkSync(file); else writeFileSync(file, text); const files = s.calls.length;
    for (const [path, method, body] of [["/reports"], [`/reports/${theirs.id}`], [`/reports/${theirs.id}/export`, "POST", { format: "pdf" }], ["/export", "POST", { spec: s.spec({ audience: "partner" }), format: "pdf" }], ["/templates?official=1"], ["/mail"], ["/activity"]]) { const r = await get("partner", path, method, body); assert.equal(r.status, 503, `${text} ${path}`); assert.equal(r.body.error.code, "PARTNERS_CLOSED"); }
    assert.equal((await get("partner", "/me")).status, 200, "who they are is still answered"); assert.equal((await pdf("state", theirs)).status, 503, "nor does one of ours make a file for them"); assert.equal(s.calls.length, files, "nothing was drawn for partners");
    assert.equal(await parts("state", own), before.own, String(text)); assert.equal((await pdf("state", own)).status, 200); await s.app.refresh(); assert.equal((await get("national", "/templates?official=1")).body.templates.length, before.templates);
    assert.equal(said().filter((x) => /SETTINGS MISSING/.test(x)).length, n + 1, "said once each time");
    writeFileSync(file, whole); assert.equal(await parts("partner", theirs), before.theirs, "whole again: theirs again"); assert.equal((await pdf("partner", theirs)).status, 200); assert.equal(said().filter((x) => /whole again/.test(x)).length, n + 1);
  }
  const less = JSON.parse(whole); for (const m of less.measures) if (m.key === "tasks") delete m.partnerSafe; writeFileSync(file, "{ half"); assert.equal((await get("partner", `/reports/${theirs.id}`)).status, 503); writeFileSync(file, JSON.stringify(less));
  assert.equal((await pdf("partner", theirs)).status, 200); assert.deepEqual(s.calls.at(-1).spec.sections.map((x) => x.query.measure), ["success_rate"], "a mark taken away in the meantime stays away");
});
test("a planned sending to partners waits while the catalogue is broken, and goes when it is whole", async (t) => {
  t.mock.method(console, "error", () => {}); const s = await setup(); t.after(s.stop); const file = join(s.dir, "catalogue.json"), whole = readFileSync(file, "utf8"); assert.ok(realpathSync(file).startsWith(realpathSync(tmpdir()) + "/"));
  const p = await s.make("state", { audience: "partner" }), own = await s.make("state"); for (const [r, to] of [[p, "partner"], [own, "district"]]) assert.equal((await s.call("state", "POST", "/schedules", { reportId: r.id, ...daily, to: [to] })).status, 201);
  writeFileSync(file, "{ half"); await s.goto("2026-12-23T06:00:30Z"); assert.equal(s.sent.length, 1, "only the one to our own people"); assert.doesNotMatch(JSON.stringify(s.sent), /partner/i);
  writeFileSync(file, whole); for (const at of ["06:03", "06:10", "06:20", "06:40", "07:10"]) await s.goto(`2026-12-23T${at}:00Z`); assert.equal(s.sent.length, 2, "theirs, late, and once");
});
test("never read at all: nothing is offered and nothing is open to partners", () => { const l = makeLens({ cataloguePath: "/none" }); assert.deepEqual(l.catalogue().reports, []); assert.equal(l.openToPartners(), false); assert.throws(() => l.as(P.person("partner")), { code: "PARTNERS_CLOSED", transient: true }); assert.throws(() => l.as(P.person("national"), { partner: true }), { code: "PARTNERS_CLOSED" }); assert.ok(l.as(P.person("national"))); });
test("broken before anybody asked anything: a partner still learns who they are, and no more", async (t) => {
  t.mock.method(console, "error", () => {}); const s = await setup(); t.after(s.stop); writeFileSync(join(s.dir, "catalogue.json"), "{ half");
  assert.equal((await s.call("partner", "GET", "/me")).status, 200); assert.equal((await s.call("partner", "GET", "/reports")).status, 503); assert.equal((await s.call("state", "GET", "/reports")).status, 200);
});
const DATED = { title: "Coverage by ward", audience: "partner", sections: [{ title: "Coverage", show: "kpi", overRange: "dates", query: { kind: "value", measure: "success_rate", time: { from: "2026-07-03T00:00:00Z", to: "2026-07-06T00:00:00.000Z" } } }] };
/** A planned sending to a partner about the last 3 days with data. `at`: when the catalogue breaks and when it is whole again; without it nothing breaks. */
async function planned(t, { broken = false, until = null } = {}) {
  const s = await setup(); t.after(s.stop); const file = join(s.dir, "catalogue.json"), whole = readFileSync(file, "utf8"); assert.ok(realpathSync(file).startsWith(realpathSync(tmpdir()) + "/"));
  const r = await s.make("state", DATED), made = await s.call("state", "POST", "/schedules", { reportId: r.id, when: { type: "daily", time: "07:00", range: { last: 3 } }, channel: "email", to: ["partner"], format: "pdf" }); assert.equal(made.status, 201, JSON.stringify(made.body.error));
  if (broken) writeFileSync(file, "{ half"); await s.goto("2026-12-22T06:00:05Z"); if (broken) assert.equal(s.sent.length, 0);
  for (const m of ["01", "02", "06", "07", "08", "21", "22", "23", "40", "59"]) { if (broken && until === m) writeFileSync(file, whole); await s.goto(`2026-12-22T06:${m}:30Z`); }
  const run = async () => (await s.call("state", "GET", `/schedules/${made.body.schedule.id}/runs`)).body.runs[0]; return { s, run, mend: () => writeFileSync(file, whole) };
}
const same = (s) => s.sent.map(({ to, subject, text }) => ({ to, subject, text: text.replace(/\b[a-z]_[a-z0-9]{8}\b/g, "ID") }));
test("whole again within the tries: the held sending goes to partners by itself, once, and says what it would have said on time", async (t) => {
  t.mock.method(console, "error", () => {}); const plain = await planned(t), late = await planned(t, { broken: true, until: "06" });
  assert.equal(plain.s.sent.length, 1); assert.equal(late.s.sent.length, 1, "once"); assert.deepEqual(same(late.s), same(plain.s)); assert.equal((await late.run()).status, "sent");
  assert.deepEqual(late.s.calls.map((c) => c.spec.sections), plain.s.calls.map((c) => c.spec.sections), "the same figures and dates in the file"); assert.match(late.s.sent[0].text, /whole campaign, 2 July to 31 August 2026/, "partners' figures have no days");
});
test("broken for longer than the tries: that sending is recorded as failed and not sent later; the next one goes as planned", async (t) => {
  t.mock.method(console, "error", () => {}); const x = await planned(t, { broken: true }); const run = await x.run(); assert.equal(run.status, "failed"); assert.equal(run.attempts, 4); assert.equal(x.s.sent.length, 0);
  x.mend(); await x.s.goto("2026-12-22T09:00:00Z"); assert.equal(x.s.sent.length, 0); await x.s.goto("2026-12-23T06:00:05Z"); assert.equal(x.s.sent.length, 1);
});
