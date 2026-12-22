// A person's own report type, and the dates of a report, against the running app. Nothing is sent. It removes what it made.
//   node test/types.mjs [http://127.0.0.1:8540]
import assert from "node:assert/strict";
import { NAME, tidied } from "./tidy.mjs";
import { B, SHARE, as, at, idOf, ok } from "./who.mjs";
let n = 0; const step = (t) => console.log(`${++n}. ${t}`), made = [], typeOf = async (who, id) => (await ok(B, who, "/api/types")).types.find((t) => t.id === id), stored = async (id) => (await ok(SHARE, "state", `/templates/${id}`)).template;
await tidied(["state", "district"], async () => {
  // dates
  const d = await ok(B, "state", "/api/setup?type=t_daily-progress"); assert.equal(d.type.usual, 1); assert.ok(d.lastDay); assert.ok(!/this day/.test(d.type.answers));
  const day = { from: d.lastDay, to: d.lastDay }, one = await ok(B, "state", "/api/preview", { spec: d.spec, dates: day }), all = await ok(B, "state", "/api/preview", { spec: d.spec, dates: null });
  console.log(`   one day: ${one.pages} pages, the whole campaign: ${all.pages}`);
  assert.equal((await at(B, "state", "/api/preview", { spec: d.spec, dates: { from: "2026-09-01", to: "2026-08-01" } })).j.error.code, "DATES"); step(`a preview for ${d.lastDay} and one for the whole campaign; wrong dates are refused`);

  // a type of one's own
  assert.equal((await at(B, "state", "/api/type", { title: " ", question: "x" })).status, 422);
  const { id } = await ok(B, "state", "/api/type", { title: "Console test type", question: "Does it work?" }); made.push(id);
  assert.equal((await typeOf("state", id)).by, "you"); assert.equal(await typeOf("district", id), undefined); step("made from empty; only its author sees it");
  let s = await ok(B, "state", `/api/setup?type=${id}`); assert.ok(s.type.own && !s.spec.sections.length);
  const base = { type: id, campaign: s.campaign, last: 0 }, sections = d.spec.sections.slice(0, 3);
  let v = (await ok(B, "state", "/api/type/save", { ...base, version: s.type.version, spec: { ...s.spec, sections } })).version;
  let t = await stored(id); assert.equal(t.spec.sections.length, 3); assert.ok(!/Zemebodor|SMC 2026/.test(JSON.stringify(t.spec.sections.map((x) => x.query)))); step("parts saved into the type, without this person's campaign or place");
  s = await ok(B, "state", `/api/setup?type=${id}`); assert.equal(s.spec.sections.length, 3); assert.match(JSON.stringify(s.spec), /Zemebodor/); assert.equal((await at(B, "state", "/api/type/save", { ...base, version: v - 1, spec: s.spec })).status, 409); step("opened again, filled in for this person; an old version can't overwrite a newer one");
  for (const [who, may] of [["district", false], ["state", true]]) { const r = await at(B, who, "/api/type/offer", { type: id, on: true }); assert.equal(r.status < 300, may, `${who}: ${r.status} ${JSON.stringify(r.j)}`); }
  const theirs = await typeOf("district", id); assert.ok(theirs && theirs.by !== "you"); const f = await ok(B, "district", `/api/setup?type=${id}`); assert.ok(!f.type.own); assert.match(JSON.stringify(f.spec), /Belepim/);
  assert.equal((await at(B, "district", "/api/type/save", { ...base, version: v, spec: f.spec })).status, 403); assert.equal((await at(B, "district", "/api/type/remove", { type: id })).status, 403); assert.equal(await typeOf("partner", id), undefined); step("offered by someone who may approve: a colleague gets it for their own area and can't change it; a partner doesn't see it");
  await ok(B, "state", "/api/type/offer", { type: id, on: false }); assert.equal(await typeOf("district", id), undefined); step("taken back");
  const two = (await ok(B, "district", "/api/type", { title: "Console test copy", question: "A copy?", from: "t_daily-progress" })).id; made.push(two); const c = await ok(B, "district", `/api/setup?type=${two}`); assert.equal(c.spec.sections.length, d.spec.sections.length); assert.equal(c.can.offer, false); assert.ok(c.can.whyOffer); step(`a district person's copy has all ${c.spec.sections.length} parts; offering is refused: “${c.can.whyOffer}”`);

  // the schedule carries the dates; a type that is being sent can't be removed
  const plan = { ...base, spec: s.spec, changed: false, saved: null, to: [await idOf("state")], partner: false, format: "pdf", last: 1, when: { type: "daily", time: "07:00", endsOn: s.lastDays[0] } };
  const r = await ok(B, "state", "/api/save", plan); assert.equal(r.sends[0].when.range.last, 1); s = await ok(B, "state", `/api/setup?type=${id}`); assert.equal(s.sends[0].when.range.last, 1); assert.deepEqual([s.spec.range.from, s.spec.range.to], [s.lastDay, s.lastDay]); step(`each run is about the last day: ${r.sends[0].plain}`);
  const nx = await ok(B, "state", "/api/next", { report: s.saved.id, when: { ...plan.when, range: { last: 1 } }, to: ["role:district"] }); assert.ok("startNote" in nx); console.log("   startNote:", nx.startNote);
  assert.equal((await at(B, "state", "/api/type/remove", { type: id })).j.error.code, "BEING_SENT");
  await ok(B, "state", "/api/save", { ...plan, saved: s.saved, changed: true, last: 0, scheduleId: s.sends[0].id }); s = await ok(B, "state", `/api/setup?type=${id}`); assert.equal(s.sends[0].when.range, undefined); assert.equal(s.spec.range ?? null, null); step("back to the whole campaign; a type that is being sent can't be removed");

  // what partners read as the title
  const own = await ok(B, "state", "/api/setup?type=t_partner-summary"), k = own.spec.sections.findIndex((x) => x.query?.kind && x.show !== "text"); if (own.saved) console.log("   partner title not tested: someone has a setup of it");
  else { const title = `${NAME}, partners`, typed = { ...own.spec, title, sections: own.spec.sections.map((x, i) => { if (i !== k) return x; const { internalOnly, ...rest } = x; return { ...rest, title: "Typed part" }; }) }; const q = await ok(B, "state", "/api/titles", { spec: typed }); assert.deepEqual(q.titles.map((x) => x.title), [title, "Typed part"]); console.log("  ", q.question, JSON.stringify(q.titles));
  for (const yes of [false, true]) { const x = await ok(B, "state", "/api/save", { type: "t_partner-summary", campaign: own.campaign, spec: typed, changed: true, saved: null, last: 1, to: [], partner: true, titlesForPartners: yes ? [title, "Typed part"] : [], format: "pdf", when: plan.when }), y = await ok(B, "state", "/api/setup?type=t_partner-summary"), rid = y.partnerSends[0].reportId;
    const seen = (await ok(SHARE, "partner", "/reports")).reports.find((z) => z.id === rid)?.title; console.log(`   typed “${title}”, answered ${yes ? "yes" : "no"}: partners see “${seen}”, ours says ${JSON.stringify(y.yes)}`); assert.deepEqual(y.yes.toSorted(), yes ? [title, "Typed part"].toSorted() : []); const inside = (await ok(SHARE, "partner", `/reports/${rid}`)).report.spec.sections.some((z) => z.title === "Typed part"); assert.equal(inside, yes);
    const p = (await ok(SHARE, "partner", `/reports/${rid}`)).report.spec, file = await fetch(`${SHARE}/export`, { method: "POST", headers: { ...as("partner"), "content-type": "application/json" }, body: JSON.stringify({ spec: p, format: "pdf" }) }); assert.equal(file.status, 200, "a partner can open the file"); await file.arrayBuffer(); assert.equal(y.partnerSends[0].when.range, undefined); assert.equal(seen === title, yes); await ok(SHARE, "state", `/reports/${rid}`, undefined, "DELETE"); await at(SHARE, "state", `/reports/${x.saved.id}`, undefined, "DELETE"); } }
  step("partners get the typed title only after a yes; their version has no dates, and its file opens");
});
console.log("all passed");
