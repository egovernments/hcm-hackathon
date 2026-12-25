// Rewritten texts: who may write them, who reads them, what they may hold. Nothing here needs a running service.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setup } from "./helpers.mjs";
import { SETTINGS } from "../config.mjs";
import { changeText, holdsFigure, holdsLink, tidy } from "../said.mjs";
import { forFiles, forReader, learnPlaces, onlyThere } from "../wording.mjs";

const NATIONAL = "national", DISTRICT = "district", STATE = "state";
const V = "{{a|value}}", part = { id: "a", title: "Visits", show: "kpi", query: { kind: "value", measure: "tasks" } }, more = { id: "b", title: "By ward", show: "bar", query: { kind: "breakdown", measure: "tasks", dimension: "ward" } };
const words = (log) => async ({ spec, who }) => { log.push({ spec, who }); return { said: spec.said ? spec.said.replace(V, `<${who.area}>`) : null, parts: {} }; };
const start = async (o = {}) => { const asked = [], t = await setup({ words: words(asked), ...o }); return { ...t, asked }; };
const report = (o = {}) => ({ title: "Daily", campaign: "SMC 2026", audience: "internal", sections: [part, more], ...o });
const save = (t, who, r, spec) => t.call(who, "PUT", `/reports/${r.id}`, { spec, baseVersion: r.version });

SETTINGS.liveTexts = true; // the second step; the tests below say what holds without it
test("without the switch, sentences with live figures are refused and everything else works", async () => {
  SETTINGS.liveTexts = false; const t = await start(); try {
    const r = await t.make(NATIONAL, { sections: [part, more] }); for (const o of [{ said: "Mine" }, { sections: [{ ...part, note: V }, more] }]) { const x = await save(t, NATIONAL, r, { ...r.spec, ...o }); assert.equal(x.status, 422); assert.match(x.body.error.message, /can't be rewritten yet/); }
    const s = await save(t, NATIONAL, r, { ...r.spec, sections: [{ ...part, note: "Seen by the team" }, more] }); assert.equal(s.status, 200); assert.equal(s.body.report.changedTexts[0].at, "a.note"); assert.equal(s.body.report.changedTexts[0].was, "");
  } finally { t.stop(); SETTINGS.liveTexts = true; }
});
test("a renamed report still says what it was called, to its owner only", async () => {
  const t = await start(); try {
    let r = await t.make(NATIONAL, { sections: [part, more] }); const old = r.title; r = (await save(t, NATIONAL, r, { ...r.spec, title: "Another name" })).body.report;
    await t.call(NATIONAL, "PUT", `/reports/${r.id}/access`, { level: "everyone" }); const of = async (who) => (await t.call(who, "GET", "/reports")).body.reports.find((x) => x.id === r.id);
    assert.equal((await of(NATIONAL)).titleWas, old); assert.equal("titleWas" in (await of(DISTRICT)), false);
  } finally { t.stop(); }
});
test("one text changed, and nothing else", () => {
  const s = report({ sections: [part, { id: "w", title: "Words", show: "text", text: "Old" }] }), was = JSON.stringify(s);
  assert.equal(changeText(s, "title", " New\n name ").spec.title, "New name"); assert.equal(changeText(s, "a.note", "Look").spec.sections[0].note, "Look"); assert.equal(changeText(s, "w.text", "One\n\n\n\nTwo").spec.sections[1].text, "One\n\nTwo");
  assert.equal(changeText(s, "a.note", "").spec.sections[0].note, ""); assert.equal(JSON.stringify(s), was); assert.equal(changeText(s, "a.title", "X").spec.sections[1], s.sections[1]);
  for (const [at, x, re] of [["title", " ", /title/], ["w.text", "", /remove the section/], ["a.text", "x", /can't be changed/], ["gone.note", "x", /can't be changed/], ["a.query", "x", /can't be changed/], ["said", "x", /can't be changed/], ["a.note", "see www.evil.test", /address/], ["title", "x".repeat(161), /160/]]) assert.match(changeText(s, at, x).why ?? "", re, at);
});
test("a typed figure is told from a date, a time and a cycle", () => {
  for (const s of ["Belozu reached 81%", "81 visits", "Coverage in cycle 3 was 81", "7,2"]) assert.ok(holdsFigure(s), s);
  for (const s of ["Lower in cycle 3 than in cycle 2", "Change from cycle 1 to cycle 3: see below", "From 2 July to 31 August 2026", "One team is late", "SMC 2026 went well"]) assert.ok(!holdsFigure(s), s);
});
test("text is text: no addresses, no control characters", () => {
  for (const s of ["see https://evil.example/x", "www.evil.test", "javascript:alert(1)", "write to a.b@example.net", "go to evil.com now", "[here](http://x.y)"]) assert.ok(holdsLink(s), s);
  for (const s of ["Done. Next week we go on", "e.g. the ward", "<b>bold</b>", "A/B"]) assert.ok(!holdsLink(s), s);
  assert.equal(tidy("a\u202Eb\u0007 \n c\uE000", "said"), "ab c"); assert.equal(tidy("a \n\n\n\nb", "text"), "a\n\nb");
});
test("a report without rewritten texts is the same object everywhere", () => {
  const s = report(); assert.equal(forReader(s, "*"), s); assert.equal(forFiles(s, "*", false), s); assert.equal(forFiles(s, "*", true), s);
});
test("the server notes who, when and what it was; a browser can't", async () => {
  const t = await start(); try {
    const r = await t.make(NATIONAL, { sections: [part, more] }); assert.equal(r.spec.wording, undefined);
    let s = await save(t, NATIONAL, r, { ...r.spec, said: `All in all ${V} visits`, wording: { title: { by: "somebody", was: "x" } }, sections: [{ ...part, title: "Visits made" }, more] });
    assert.equal(s.status, 200, JSON.stringify(s.body)); let w = s.body.report.spec.wording; assert.deepEqual(Object.keys(w).sort(), ["a.title", "said"]); assert.equal(w["a.title"].was, "Visits"); assert.equal(w.said.was, ""); assert.equal(w.said.by, "national"); assert.ok(!("there" in w.said));
    assert.deepEqual(s.body.report.changedTexts.map((x) => x.at).sort(), ["a.title", "said"]); assert.ok(s.body.report.changedTexts[0].by.label);
    s = await save(t, NATIONAL, s.body.report, { ...s.body.report.spec, sections: [{ ...part, title: "Visits, again" }, more] }); assert.equal(s.body.report.spec.wording["a.title"].was, "Visits", "the first wording stays the original");
    s = await save(t, NATIONAL, s.body.report, { ...s.body.report.spec, said: "", sections: [part, more] }); assert.equal(s.body.report.spec.wording, undefined, "back to the original leaves no mark"); assert.equal("said" in s.body.report.spec, false);
  } finally { t.stop(); }
});
test("readers get the words, never who changed them or what they were", async () => {
  const t = await start(); try {
    let r = await t.make(NATIONAL, { sections: [part, more] }); r = (await save(t, NATIONAL, r, { ...r.spec, said: `Good: ${V}`, title: "New title" })).body.report;
    await t.call(NATIONAL, "PUT", `/reports/${r.id}/access`, { level: "everyone" });
    for (const path of [`/reports/${r.id}`, `/reports/${r.id}?scoped=1`, `/reports/${r.id}/versions/${r.version}`]) { const x = await t.call(DISTRICT, "GET", path); assert.equal(x.status, 200); const s = JSON.stringify(x.body); assert.ok(s.includes("Good: "), path); assert.ok(!/wording|changedTexts/.test(s), path); }
    assert.ok((await save(t, DISTRICT, r, { ...r.spec, said: "Mine" })).status >= 403, "a reader can't change it");
    await t.call(NATIONAL, "POST", `/reports/${r.id}/export`, { format: "pdf" }); assert.ok(!JSON.stringify(t.calls.at(-1).spec).includes("wording")); assert.equal(t.calls.at(-1).spec.said, `Good: ${V}`);
  } finally { t.stop(); }
});
test("a typed number or a place goes only to readers of the same area; the others get our own sentence", async () => {
  const t = await start(); try {
    for (const said of ["Belozu reached 81%", "Look at Belozu first"]) {
      let r = await t.make(NATIONAL, { sections: [part, more] }); r = (await save(t, NATIONAL, r, { ...r.spec, said, sections: [{ ...part, said }, more] })).body.report; assert.ok(r.spec.wording.said.there);
      await t.call(NATIONAL, "PUT", `/reports/${r.id}/access`, { level: "everyone" });
      for (const path of [`/reports/${r.id}`, `/reports/${r.id}?scoped=1`, `/reports/${r.id}/versions/${r.version}`]) assert.ok(!JSON.stringify((await t.call(DISTRICT, "GET", path)).body).includes("Belozu"), path);
      await t.call(DISTRICT, "POST", `/reports/${r.id}/export`, { format: "pdf" }); assert.ok(!JSON.stringify(t.calls.at(-1).spec).includes("Belozu"));
      await t.call(NATIONAL, "POST", `/reports/${r.id}/export`, { format: "pdf" }); assert.equal(t.calls.at(-1).spec.said, said);
      assert.deepEqual((await t.call(DISTRICT, "POST", "/words", { report: r.id })).body.said, null);
    }
  } finally { t.stop(); }
});
test("an editor elsewhere doesn't see such a sentence, and saving doesn't lose it", async () => {
  const t = await start(); try {
    let r = await t.make(NATIONAL, { sections: [part, more] }); r = (await save(t, NATIONAL, r, { ...r.spec, said: "Exactly 81 visits" })).body.report;
    await t.call(NATIONAL, "PUT", `/reports/${r.id}/access`, { level: "shared", with: [{ role: "state" }], right: "edit" });
    const seen = (await t.call(STATE, "GET", `/reports/${r.id}`)).body.report; assert.equal(seen.right, "edit"); assert.equal(seen.spec.said, undefined);
    const s = await save(t, STATE, seen, { ...seen.spec, title: "Other" }); assert.equal(s.status, 200); assert.equal((await t.call(NATIONAL, "GET", `/reports/${r.id}`)).body.report.spec.said, "Exactly 81 visits");
  } finally { t.stop(); }
});
test("what a text can't hold is refused, with the text named", async () => {
  const t = await start(); try {
    const r = await t.make(NATIONAL, { sections: [part, more] }), no = async (o, re) => { const x = await save(t, NATIONAL, r, { ...r.spec, ...o }); assert.equal(x.status, 422, JSON.stringify(o)); assert.match(x.body.error.message, re); };
    await no({ title: `Visits ${V}` }, /titles take no figures/); await no({ said: "{{gone|value}} visits" }, /no longer in the report/); await no({ said: "x".repeat(401) }, /400 characters/); await no({ said: "see www.evil.test" }, /address/); await no({ said: { a: 1 } }, /must be text/);
    await no({ sections: [{ ...part, note: "{{gone|value}}" }, more] }, /“Visits”/);
    const x = await save(t, NATIONAL, r, { ...r.spec, said: '<img src=x onerror="alert(1)">' }); assert.equal(x.body.report.spec.said, '<img src=x onerror="alert(1)">', "kept as the characters it is");
  } finally { t.stop(); }
});
test("the official template stays, and a template takes no sentence about one place", async () => {
  const t = await start(); try {
    const spec = report({ campaign: "", said: `Visits: ${V}` }), made = await t.call(STATE, "POST", "/templates", { spec, requiresApproval: false }); assert.equal(made.status, 201, JSON.stringify(made.body)); assert.equal(made.body.template.spec.wording, undefined);
    const u = (await t.call(STATE, "POST", `/templates/${made.body.template.id}/use`, { values: {}, title: "Mine", save: true })).body.report; assert.equal(u.spec.said, `Visits: ${V}`); assert.equal(u.spec.wording, undefined);
    const s = await save(t, STATE, u, { ...u.spec, said: "Another" }); assert.equal(s.body.report.spec.wording.said.was, `Visits: ${V}`);
    const back = (await t.call(STATE, "GET", `/templates/${made.body.template.id}`)).body.template; assert.equal(back.spec.said, `Visits: ${V}`); assert.equal(back.version, 1);
    assert.equal((await t.call(STATE, "POST", "/templates", { spec: { ...spec, said: "81 visits" }, requiresApproval: false })).status, 422);
  } finally { t.stop(); }
});
test("partners get no rewritten sentence, by any way out", async () => {
  const t = await start(); try {
    const secret = "Zebra words", note = `Zebra note ${V}`; let r = await t.make(NATIONAL, { sections: [{ ...part, said: secret, note }, more], said: secret });
    const c = await t.call(NATIONAL, "POST", `/reports/${r.id}/copy`, { audience: "partner" }); assert.equal(c.status, 201, JSON.stringify(c.body)); assert.ok(!JSON.stringify(c.body).includes("Zebra"));
    // put there by hand, by the owner of the partner version
    const p = (await save(t, NATIONAL, c.body.report, { ...c.body.report.spec, said: secret, sections: c.body.report.spec.sections.map((s) => ({ ...s, said: secret })) })).body.report; assert.equal(p.spec.said, secret);
    await t.call(NATIONAL, "PUT", `/reports/${p.id}/access`, { level: "shared", with: [{ role: "partner" }] });
    for (const path of [`/reports/${p.id}`, `/reports/${p.id}?scoped=1`, `/reports/${p.id}/versions`, `/reports/${p.id}/versions/${p.version}`, "/reports"]) { const x = await t.call("partner", "GET", path); assert.ok(!JSON.stringify(x.body).includes("Zebra"), path); }
    t.calls.length = 0; await t.call("partner", "POST", `/reports/${p.id}/export`, { format: "pdf" }); await t.call(NATIONAL, "POST", `/reports/${p.id}/export`, { format: "pdf" });
    for (const channel of ["email", "sms", "whatsapp"]) assert.ok(!JSON.stringify((await t.call(NATIONAL, "POST", "/preview", { reportId: p.id, channel, to: ["role:partner"] })).body).includes("Zebra"), channel);
    await t.call(NATIONAL, "POST", "/shares", { reportId: p.id, channel: "email", to: ["role:partner"], format: "pdf" });
    assert.ok(t.calls.length >= 2); assert.ok(!JSON.stringify(t.calls.map((x) => x.spec)).includes("Zebra")); assert.ok(!JSON.stringify(t.sent.map((m) => [m.subject, m.text, m.html])).includes("Zebra")); assert.ok(!JSON.stringify(t.asked.map((x) => x.spec)).includes("Zebra"));
    assert.equal((await t.call("partner", "POST", "/words", { report: p.id })).body.said, null);
  } finally { t.stop(); }
});
test("the email says the rewritten line with the reader's own figures, and ours right after it", async () => {
  const t = await start(); try {
    let r = await t.make(NATIONAL, { sections: [part, more], said: `Teams made ${V} visits` });
    const x = await t.call(NATIONAL, "POST", "/shares", { reportId: r.id, channel: "email", to: ["role:district"] }); assert.ok(x.status < 300, JSON.stringify(x.body)); const m = t.sent[0]; assert.ok(m, "sent");
    assert.match(m.subject, /Teams made </); assert.match(m.text, /Teams made <Zemebodor\|Belepim> visits\.\n\n\S/); assert.ok(!m.html.includes("<Zemebodor"), "escaped"); assert.ok(m.html.includes("&#60;Zemebodor"));
    const broken = await start({ words: async () => { throw new Error("down"); } }); try { r = await broken.make(NATIONAL, { sections: [part, more], said: `Teams made ${V} visits` }); await broken.call(NATIONAL, "POST", "/shares", { reportId: r.id, channel: "email", to: ["role:district"] }); assert.ok(!/Teams made|\{\{/.test(broken.sent[0].text + broken.sent[0].subject)); } finally { broken.stop(); }
  } finally { t.stop(); }
});
test("asking for the words: as oneself, only what one may open, and nothing is asked when nothing was rewritten", async () => {
  const t = await start(); try {
    const plain = await t.make(NATIONAL, { sections: [part, more] }), r = await t.make(NATIONAL, { sections: [part, more], said: `Now ${V}` });
    assert.deepEqual((await t.call(NATIONAL, "POST", "/words", { report: plain.id })).body.parts, {}); assert.equal(t.asked.length, 0);
    assert.equal((await t.call(DISTRICT, "POST", "/words", { report: r.id })).status, 404); assert.equal((await t.call(null, "POST", "/words", { report: r.id })).status, 401);
    await t.call(NATIONAL, "PUT", `/reports/${r.id}/access`, { level: "everyone" }); const x = await t.call(DISTRICT, "POST", "/words", { report: r.id }); assert.equal(x.body.said, "Now <Zemebodor|Belepim>"); assert.equal(t.asked.at(-1).who.role, "district");
    assert.ok(JSON.stringify((await t.call(DISTRICT, "GET", "/audit?mine=1")).body).includes("words"), "written down");
  } finally { t.stop(); }
});
test("somebody who may change it from another area doesn't get an old wording about this one", async () => {
  const t = await start(); try {
    let r = await t.make(NATIONAL, { sections: [{ ...part, note: "Belozu stood at 81%" }, { ...more, note: "Read this first" }] }); r = (await save(t, NATIONAL, r, { ...r.spec, sections: [{ ...part, note: "Better now" }, { ...more, note: "Read this last" }] })).body.report;
    assert.equal(r.spec.wording["a.note"].was, "Belozu stood at 81%", "the writer still has it"); await t.call(NATIONAL, "PUT", `/reports/${r.id}/access`, { level: "shared", with: [{ role: "state" }], right: "edit" });
    const x = (await t.call(STATE, "GET", `/reports/${r.id}`)).body.report; assert.equal(x.right, "edit"); assert.ok(x.changedTexts.length === 2); assert.ok(!JSON.stringify(x).includes("81%"));
  } finally { t.stop(); }
});
test("a list of places that is cut off or missing: any name counts as a place", () => {
  try { learnPlaces([], true); for (const s of ["Look at Pluwabo first", "Pluwabo is behind", "Good work. Pluwabo leads"]) assert.ok(onlyThere(s), s); for (const s of ["Most teams are on time", "Good: {{a|value}} by now"]) assert.ok(!onlyThere(s), s);
    learnPlaces(Array.from({ length: 500 }, (_, i) => ({ name: `Place${i}`, level: "Community" })), true); assert.ok(onlyThere("Look at Pluwabo first"), "cut off at 500"); learnPlaces([{ name: "Belozu", level: "Ward" }], false); assert.ok(onlyThere("Look at Pluwabo first"), "one person's own area only");
    learnPlaces([{ name: "Belozu", level: "Ward" }], true); assert.ok(!onlyThere("Look at Pluwabo first")); assert.ok(onlyThere("Look at Belozu first")); } finally { learnPlaces([], true); }
});
test("a long rewritten line gives a clean subject and a short SMS", async () => {
  const long = `Most teams are on time and ${"the work goes on as planned, ".repeat(12)}so ${V}`, asked = [], t = await start({ words: async (x) => { asked.push(x); return { said: `${long.replace(V, "81.2%")}!`, parts: {} }; } }); try {
    const r = await t.make(NATIONAL, { sections: [part, more], said: long }); await t.call(NATIONAL, "POST", "/shares", { reportId: r.id, channel: "email", to: ["role:district"] });
    const m = t.sent[0]; assert.ok(m.subject.length <= 190, `${m.subject.length}`); assert.ok(!/[\r\n{}]/.test(m.subject)); assert.ok(!/[.!?]{2}/.test(m.text.replace(/\.{3}/g, ""))); assert.equal(asked[0].wait, 10000);
    const plain = await t.make(NATIONAL, { sections: [part, more] }), sms = async (id) => (await t.call(NATIONAL, "POST", "/preview", { reportId: id, channel: "sms" })).body.preview.text; const [a, b] = [await sms(r.id), await sms(plain.id)]; assert.ok(a.length <= Math.max(160, b.length), `${a.length} ${b.length}: ${a}`);
  } finally { t.stop(); }
});
test("an older version keeps a wording about its writer's area from readers elsewhere, says so, and nobody brings back what they may not read", async () => {
  const t = await start(), OTHER = ["district", "district-2"]; try {
    let r = await t.make(DISTRICT, { title: "Belozu stood at 81%", sections: [{ ...part, note: "4 deaths in Belozu" }, { ...more, note: "read this first" }] }); r = (await save(t, DISTRICT, r, { ...r.spec, title: "Better now", sections: [{ ...part, note: "all is well" }, { ...more, note: "read this last" }] })).body.report;
    await t.call(DISTRICT, "PUT", `/reports/${r.id}/access`, { level: "everyone" }); const old = async (who) => [(await t.call(who, "GET", `/reports/${r.id}/versions/1`)).body, (await t.call(who, "GET", `/reports/${r.id}?version=1`)).body];
    for (const x of await old(OTHER)) { assert.ok(!/81%|4 deaths/.test(JSON.stringify(x)), JSON.stringify(x).slice(0, 300)); assert.ok(JSON.stringify(x).includes("read this first"), "what fits everywhere stays"); }
    assert.deepEqual((await old(OTHER))[0].version.textsLeftOut, ["title", "a.note"]); for (const x of await old(DISTRICT)) assert.ok(/81%/.test(JSON.stringify(x)) && /4 deaths/.test(JSON.stringify(x)), "the writer has it all");
    await t.call(DISTRICT, "PUT", `/reports/${r.id}/access`, { level: "shared", with: [{ role: "state" }], right: "edit" }); const back = await t.call(STATE, "POST", `/reports/${r.id}/restore`, { version: 1 }); assert.equal(back.status, 200, JSON.stringify(back.body).slice(0, 300));
    const now = back.body.report.spec; assert.equal(now.title, "Better now"); assert.deepEqual(now.sections.map((s) => s.note), ["all is well", "read this first"]); assert.ok(!JSON.stringify(back.body).includes("81%"));
  } finally { t.stop(); }
});
test("a web or mail address is refused whoever saves it; what was there stays, and a report can be copied", async () => {
  const t = await start(); try {
    for (const [at, o] of [["title", { title: "See www.example.org" }], ["subtitle", { subtitle: "mail a@example.org" }], ["a.note", { sections: [{ ...part, note: "javascript:alert(1)" }] }]]) { const x = await t.call(NATIONAL, "POST", "/reports", { spec: report({ sections: [part], ...o }) }); assert.deepEqual([x.status, x.body.error?.code], [422, "TEXT"], at); assert.match(x.body.error.message, /address/); }
    const r = await t.make(NATIONAL, { sections: [part] }), v = t.app.db.get("SELECT spec FROM versions WHERE item_id = ?", r.id), s = JSON.parse(v.spec); s.sections[0].note = "see www.example.org"; t.app.db.run("UPDATE versions SET spec = ? WHERE item_id = ?", JSON.stringify(s), r.id);
    assert.equal((await save(t, NATIONAL, r, { ...s, subtitle: "Another line" })).status, 200); assert.equal((await t.call(NATIONAL, "POST", `/reports/${r.id}/copy`, {})).status, 201); assert.equal((await t.call(NATIONAL, "POST", "/templates", { spec: report({ subtitle: "www.example.org" }) })).status, 422);
  } finally { t.stop(); }
});
