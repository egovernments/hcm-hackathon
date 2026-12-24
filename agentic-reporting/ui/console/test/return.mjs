// Back from the report editor: a report opens by its number, and the dates chosen for it stay. And: a typed number is asked about before others can read it. Everything it makes is removed.
//   node test/return.mjs [address]     as for the other tests, see who.mjs. The part about typed numbers runs where the sharing service asks (ASKS=1)
import assert from "node:assert/strict";
import { B, SHARE, at, ok } from "./who.mjs";
import { tidied } from "./tidy.mjs";
const TYPE = "t_campaign-review", report = async (who, id) => (await ok(SHARE, who, `/reports/${id}`)).report;
const of = (s, title, more = {}) => ({ type: s.type.real, campaign: s.campaign, spec: { ...s.spec, title }, title, changed: true, last: 0, saved: null, to: [s.me.id], when: { type: "weekly", weekday: "monday", time: "07:00", endsOn: s.lastDays[0] }, format: "pdf", formats: ["pdf"], ...more });
await tidied(["state", "district"], async () => {
  const s = await ok(B, "state", `/api/setup?type=${TYPE}`), d = await ok(B, "state", "/api/draft", of(s, "Console test, dates")), id = d.saved.id;
  const by = await ok(B, "state", `/api/setup?report=${id}`); assert.equal(by.saved.id, id); assert.equal(by.type.id, s.type.id); assert.equal(by.campaign, s.campaign); assert.equal(by.ownDates, null, "a report about the whole campaign names no dates");
  for (const [who, x] of [["district", id], ["state", "r_nothing"]]) { const r = await at(B, who, `/api/setup?report=${x}`); assert.equal(r.status, 404); assert.match(r.j.error.message, /can't be set up here/); }
  // The editor saves other dates for it, as it does: the whole report, each part by its own rule.
  const { withRange } = await import("../../../services/share/ranges.mjs"), { catalogue } = await import("../dates.mjs"), last = s.rounds.at(-1), range = { from: last.from, to: last.to }, was = await report("state", id);
  const r = await ok(SHARE, "state", `/reports/${id}`, { spec: withRange(was.spec, range, catalogue(), s.campaign), baseVersion: was.version, note: "Console test" }, "PUT"), kept = (await report("state", id)).spec;
  const back = await ok(B, "state", `/api/setup?report=${id}`); assert.deepEqual(back.ownDates, range); assert.equal(back.saved.version, r.report.version);
  const again = await ok(B, "state", "/api/draft", of(back, back.spec.title, { saved: back.saved, last: -1, scheduleId: back.sends[0]?.id })), now = (await report("state", id)).spec; assert.equal(again.saved.id, id);
  assert.deepEqual(now, kept, "saving in Report setup changes nothing in the report"); const plan = (await ok(B, "state", `/api/setup?report=${id}`)).sends[0]; assert.ok(!plan?.when.range, "the plan sends the report with its own dates");
  await ok(B, "state", "/api/draft", of(back, back.spec.title, { saved: again.saved, last: 0, scheduleId: plan?.id })); assert.equal((await ok(B, "state", `/api/setup?report=${id}`)).ownDates, null, "somebody who picks the whole campaign gets it");
  console.log("ok    by its number, with its dates");
  if (process.env.ASKS !== "1") return;
  const title = "Console test, 61 teams were late", away = { to: ["role:district"] }, asked = await at(B, "state", "/api/save", of(s, title, away)); assert.equal(asked.status, 422, JSON.stringify(asked.j).slice(0, 300)); assert.equal(asked.j.error.code, "TYPED_NUMBERS"); assert.deepEqual(asked.j.texts.map((t) => t.text), [title]); assert.ok(asked.j.saved, "the report is there as a draft");
  const other = await at(B, "state", "/api/save", of(s, title, { ...away, saved: asked.j.saved, typedOk: ["something else"] })); assert.equal(other.status, 422, "a yes counts only for exactly these words");
  const yes = await ok(B, "state", "/api/save", of(s, title, { ...away, saved: other.j.saved, typedOk: [title] })); assert.equal(yes.saved.id, asked.j.saved.id); assert.ok(yes.sends.some((x) => x.active)); console.log("ok    typed numbers are asked about, once");
});
console.log("all passed");
