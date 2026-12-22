// The whole flow against the running app and the real services behind it. Mail goes only to the test inbox. It removes what it made.
//   node test/flow.mjs [http://127.0.0.1:8540]
import assert from "node:assert/strict";
import { NAME, tidied } from "./tidy.mjs";
import { B, SHARE, as, at, idOf, ok } from "./who.mjs";
const TYPE = "t_stock-out-risk";
let n = 0; const step = (t) => console.log(`${++n}. ${t}`); let before;
await tidied(["state"], async () => {
  before = new Set((await ok(SHARE, "state", "/reports")).reports.map((r) => r.id));
  assert.equal((await at(B, null, "/api/types")).status, 401); step("without a person there is nothing");
  const l = await ok(B, "state", "/api/types"); assert.ok(l.types.length > 30); assert.ok(l.can.may && l.can.partners); step(`${l.types.length} report types; a state manager may set them up`);
  let s = await ok(B, "state", `/api/setup?type=${TYPE}`); assert.equal(s.saved, null); assert.ok(s.spec.sections.length > 1); assert.ok(s.groups.some((g) => g.key === "role:district")); step(`a new setup with ${s.spec.sections.length} parts`);
  const b = { type: TYPE, campaign: s.campaign, spec: { ...s.spec, title: `${NAME}, stock`, sections: s.spec.sections.slice(1) }, changed: true, saved: null, to: ["role:district"], partner: false, format: "pdf", when: { type: "weekly", weekday: "monday", time: "07:00", endsOn: s.lastDays[0] } };
  assert.equal((await at(B, "state", "/api/save", { ...b, to: [] })).status, 422); assert.equal((await at(B, "state", "/api/save", { ...b, format: "exe" })).status, 422); step("nobody chosen, or an unknown file type, is refused");
  const t = await ok(B, "state", "/api/test", { ...b, to: ["role:district", "someone@example.org"] }); assert.equal(t.status, "sent"); assert.ok(t.open);
  const sh = (await ok(SHARE, "state", `/shares?reportId=${t.saved.id}`)).shares; const got = [...new Set((JSON.stringify(sh.map((x) => x.delivery)).match(/"to":\{"id":"[^"]+/g) ?? []).map((x) => x.slice(12)))]; if (!got.length) console.log(JSON.stringify(sh).slice(0, 900)); assert.deepEqual(got, [await idOf("state")]); step("a test went to the person who asked, and to nobody else");
  let r = await ok(B, "state", "/api/save", { ...b, saved: t.saved, changed: false }); assert.equal(r.sends.length, 1); assert.deepEqual(r.sends[0].to, ["role:district"]); step(`saved and started: ${r.sends[0].plain}`);
  s = await ok(B, "state", `/api/setup?type=${TYPE}`); assert.equal(s.saved.id, r.saved.id); assert.equal(s.spec.sections.length, b.spec.sections.length); assert.equal(s.sends.length, 1); step("opened again, it is all there");
  r = await ok(B, "state", "/api/save", { ...b, saved: s.saved, changed: false, scheduleId: s.sends[0].id, format: "link", when: { type: "monthly", monthDay: "last", time: "08:30", endsOn: s.lastDays[0] } }); assert.equal(r.sends[0].when.type, "monthly"); assert.equal((await ok(B, "state", `/api/setup?type=${TYPE}`)).sends[0].format, "link"); step(`changed to a link, monthly: ${r.sends[0].plain}`);
  const wa = await ok(B, "state", `/api/message?report=${s.saved.id}&channel=whatsapp`); assert.match(wa.notice, /not connected/); step(`WhatsApp is a preview only: “${wa.notice}”`);
  assert.ok((await ok(B, "state", "/api/types")).types.find((x) => x.id === TYPE).sends.some((x) => x.active)); step("the list shows it");
  const none = await at(B, "state", "/api/save", { ...b, saved: s.saved, changed: false, partner: true, scheduleId: s.sends[0].id }); assert.equal(none.j.error?.code, "NOTHING_FOR_PARTNERS"); assert.ok(!(await ok(SHARE, "state", "/reports")).reports.some((x) => !before.has(x.id) && x.audience === "partner")); step("a report with nothing safe for partners is not sent to them, and says so");
  const extra = (await ok(B, "state", `/api/parts?from=t_partner-summary&campaign=${encodeURIComponent(s.campaign)}`)).parts[0]; b.spec = { ...b.spec, sections: [...b.spec.sections, { ...extra, id: "cx" }] };
  r = await ok(B, "state", "/api/save", { ...b, saved: s.saved, changed: true, partner: true, scheduleId: s.sends[0].id, format: "docx" }); s = await ok(B, "state", `/api/setup?type=${TYPE}`); assert.equal(s.sends.length, 1); assert.equal(s.sends[0].format, "docx"); assert.equal(s.partnerSends.length, 1); step(`partners get their own version; ${r.leftOut.length} parts left out of it`);
  const again = { ...b, spec: s.spec, saved: s.saved, partner: true, scheduleId: s.sends[0].id, partnerSend: { id: s.partnerSends[0].id, reportId: s.partnerSends[0].reportId } };
  await ok(B, "state", "/api/save", again); s = await ok(B, "state", `/api/setup?type=${TYPE}`); assert.equal(s.partnerSends.length, 1); assert.notEqual(s.partnerSends[0].reportId, again.partnerSend.reportId); step("a changed report gives partners a new version, and only one");
  await ok(B, "state", "/api/save", { ...again, saved: s.saved, changed: false, partner: false, scheduleId: s.sends[0].id, partnerSend: { id: s.partnerSends[0].id, reportId: s.partnerSends[0].reportId } }); s = await ok(B, "state", `/api/setup?type=${TYPE}`); assert.equal(s.partnerSends.length, 0); step("partners taken out again");
  assert.equal((await ok(B, "state", "/api/pause", { ids: [s.sends[0].id], active: false })).sends[0].active, false); step("stopped");
  const p = await ok(B, "state", "/api/preview", { spec: s.spec }); assert.ok(p.pages > 0 && Object.keys(p.where).length); const img = await fetch(`${B}/api/preview/${p.id}/1`, { headers: as("state") }); assert.equal(img.headers.get("content-type"), "image/png"); assert.equal((await fetch(`${B}/api/preview/${p.id}/1`, { headers: as("district") })).status, 404); step(`a preview of ${p.pages} pages, ${Object.keys(p.where).length} of ${s.spec.sections.length} parts found in it; closed to others`);
});
console.log("all passed");
