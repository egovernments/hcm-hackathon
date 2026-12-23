// All six roles, against the running app: what each one is offered, what each one may do, and that the server refuses the rest
// even when a page would ask for it. What is expected comes from docs/ux/ROLES.md and the policy, written here by hand on purpose.
// Everyone sends one test to themselves (test inbox) and starts one schedule. It removes what it made.
import assert from "node:assert/strict";
import { NAME, tidied } from "./tidy.mjs";
import { B, SHARE, as, at, idOf, ok } from "./who.mjs";
const EXPECT = { national: [true, true, true], state: [true, true, true], district: [true, true, false], analyst: [true, true, false], supervisor: [true, false, false], partner: [true, false, false] };
for (const [who, [may, others, partners]] of Object.entries(EXPECT)) {
  const type = who === "partner" ? "t_partner-summary" : "t_stock-out-risk", said = [], id = await idOf(who);
  await tidied([who], async () => {
    const l = await ok(B, who, "/api/types"); assert.deepEqual([l.can.may, l.can.others, l.can.partners], [may, others, partners], who); said.push(`${l.types.length} types`);
    let s = await ok(B, who, `/api/setup?type=${type}`); assert.equal(s.groups.length > 0, others, `${who}: groups`); assert.equal(!!s.can.whyOthers, !others); assert.equal(!!s.can.whyPartners, !partners); assert.ok(s.spec.sections.length);
    if (who === "partner") assert.equal(s.spec.audience, "partner");
    const b = { type, campaign: s.campaign, spec: { ...s.spec, title: `${NAME}, ${who}` }, changed: false, saved: s.saved, to: [id], partner: false, format: "pdf", when: { type: "daily", time: "07:00", endsOn: s.lastDays[0] } };
    if (!others) { const r = await at(B, who, "/api/save", { ...b, to: ["role:district"] }); assert.equal(r.status, 403); said.push(`others refused: “${r.j.error.message}”`); }
    if (!partners) { const r = await at(B, who, "/api/save", { ...b, partner: true }); assert.equal(r.status, 403); if (others) said.push(`partners refused: “${r.j.error.message}”`); }
    const t = await ok(B, who, "/api/test", b); if (t.wait) { // it was busy and tries again by itself: then it has to arrive that way
      let s, n = 0; do { await new Promise((r) => setTimeout(r, 5000)); s = ((await (await fetch(`${SHARE}/shares?reportId=${t.saved.id}`, { headers: as(who) })).json()).shares ?? []).find((x) => x.channel === "email"); } while (s?.status === "running" && ++n < 30); t.status = s?.status; said.push("arrived at a later try"); }
    assert.equal(t.status, "sent", who);
    const r = await ok(B, who, "/api/save", { ...b, saved: t.saved, to: others ? [id, s.groups[0].key] : [id] }); assert.equal(r.sends.length, 1); said.push(`to ${r.sends[0].toWords.join(" + ")}`);
    s = await ok(B, who, `/api/setup?type=${type}`); assert.equal(s.saved.id, t.saved.id, `${who} finds their own setup again`); assert.equal(s.sends.length, 1);
    if (s.can.limits.length) said.push(s.can.limits.join(" "));
    const p = await ok(B, who, "/api/preview", { spec: s.spec, dates: s.type.usual && s.rounds.length ? { from: s.lastDay, to: s.lastDay } : null }); said.push(`preview ${p.pages} pages`);
    console.log(`${who}: ${said.join("; ")}`);
  });
}
console.log("all six passed");
