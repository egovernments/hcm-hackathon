// The table of test/answers.mjs once more, with the model's answer arriving late: at once, after 1, 3 and 8 seconds, and never. Time is made up here, so minutes pass in no time.
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { makeTalk } from "../lib/talk.mjs";
import { asks, SAY } from "../lib/words.mjs";
import { ADDED, NOT_YES, YES } from "./answers.mjs";

const REPORT = "The medicine is used up in Belozu.", ADD = "About sixty children are still waiting.", PLACES = ["Triavizu", "Belozu", "Kelodor"], LATE = [0, 1000, 3000, 8000, Infinity], real = setImmediate;
const words = (t) => t.toLowerCase().match(/[a-z]+/g), has = (all, t) => words(t).every((w) => words(all).includes(w));
mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_800_000_000_000 });
const calm = () => new Promise((r) => real(r)), pass_ = async (ms) => { for (let at = 0; at < ms; at += 250) { mock.timers.tick(250); await calm(); await calm(); } };
/** The model gives back the whole report as it was told, like the real one, or answers a question. The first report is sorted at once; `late` holds for everything after it. */
async function start(late, last = null) {
  const said = [], passed = []; let n = 0;
  const talk = makeTalk({ id: "c", places: PLACES, line: { say: async (t) => { said.push(t); }, hush() {}, prepare() {}, finish: async () => last }, pass: async (p) => { passed.push(p); return { ok: true, chain: "e" }; },
    sorter: (o) => new Promise((ok, no) => { const wait = n++ ? late : 0; o.signal?.addEventListener("abort", () => no(new Error("stopped")), { once: true }); if (wait === Infinity) return; const all = o.text.split(/(?<=[.!?])\s+/), news = all.filter((s) => !asks(s)); setTimeout(() => ok({ report: news.length ? [o.draft, ...news].filter(Boolean).join(" ") : null, say: news.length < all.length ? "Your district officer decides that." : null, end: false, urgent: false }), wait); }) });
  talk.joined(); await pass_(250); talk.final(REPORT, true); await pass_(2000); assert.equal(said.at(-1), SAY.heard(REPORT));
  return { talk, said, passed, yes: () => passed.filter((p) => p.confirmed).map((p) => p.text).join(" "), all: () => passed.map((p) => p.text).join(" ") };
}
/** To the end of the call: "yes" as soon as the desk has read something back and waits, or hanging up now. */
async function finish(c, hang, ms = 40_000) { if (!hang) for (let i = 0; i < 40 && c.talk.view().phase === "confirming"; i++) { if (!c.talk.view().thinking) c.talk.final("Yes.", true); await pass_(500); } const h = c.talk.hangUp("caller"); await pass_(ms); await h; }

for (const late of LATE) for (const hang of [false, true]) {
  const name = `${late === Infinity ? "never" : `${late / 1000} s`}${hang ? ", hanging up" : ""}`;
  test(`the model answers after ${name}: an ordinary yes confirms, but never something added that wasn't read back`, async () => {
    for (const t of YES) {
      const a = await start(late); a.talk.final(t, true); await pass_(500); await finish(a, hang); assert.ok(a.yes().includes(REPORT), t);
      const b = await start(late); b.talk.final(ADD, true); await pass_(250); b.talk.final(t, true); if (hang) await finish(b, true); else { await pass_(250); if (late > 500) assert.equal(b.passed.length, 0, `${t}: confirmed before it was read back`); await pass_(20_000); await finish(b); }
      assert.ok(has(b.all(), REPORT) && has(b.all(), ADD), `lost after ${t}: ${b.all()}`); if (b.yes()) assert.ok(has(b.yes(), ADD), `${t}: the addition isn't in what was confirmed`);
    }
  });
  test(`the model answers after ${name}: a doubt, a no or the question said back confirms nothing and loses nothing`, async () => {
    for (const t of NOT_YES) for (const before of [null, ADD]) {
      const c = await start(late); if (before) { c.talk.final(before, true); await pass_(250); } c.talk.final(t, true); await pass_(500); assert.equal(c.yes(), "", t); await finish(c, true); assert.equal(c.yes(), "", t); assert.ok(has(c.all(), REPORT) && (!before || has(c.all(), before)), `lost after ${t}: ${c.all()}`);
      if (hang) { const h = await start(late, { text: t }); if (before) { h.talk.final(before, true); await pass_(250); } await finish(h, true); assert.equal(h.yes(), "", t); assert.ok(has(h.all(), REPORT) && (!before || has(h.all(), before)), `lost after hanging up with ${t}: ${h.all()}`); }
    }
  });
  test(`the model answers after ${name}: every addition is in what is passed on, also two in a row`, async () => {
    for (const t of ADDED) for (const before of [null, ADD]) {
      const c = await start(late); if (before) { c.talk.final(before, true); await pass_(250); } c.talk.final(t, true); await pass_(hang ? 250 : 20_000); await finish(c, hang);
      for (const x of [REPORT, before, t.split(/(?<=[.!?])\s+/).filter((s) => !asks(s)).join(" ").replace(/^yes, (?:and )?/i, "")]) if (x) assert.ok(has(c.all(), x), `lost: ${x} in ${c.all()}`);
    }
  });
  test(`the model answers after ${name}: a correction, a no or a new sentence while it still thinks isn't overwritten`, async () => {
    for (const [t, want, gone] of [["no, in Triavizu", "Triavizu", "Belozu"], ["Triavizu, not Belozu", "Triavizu", "Belozu"], ["Not Belozu, Triavizu.", "Triavizu", "Belozu"], ["No, the water pump in Kelodor is broken.", "water pump Kelodor", "medicine"], ["no", "", ""], ["never mind", "", ""]]) {
      const c = await start(late); c.talk.final(ADD, true); await pass_(250); c.talk.final(t, true); await pass_(250); if (!hang) await pass_(20_000);
      const back = want ? c.said.findLast((s) => s.includes(SAY.lead)) : c.said.findLast((s) => s.includes(SAY.lead) || s === SAY.retell); if (!want) assert.equal(back, SAY.retell, `${t}: the old report comes back`); else if (!hang) { assert.ok(has(back, want), `${t}: ${back}`); assert.ok(!has(back, gone), `${t}: the old answer has overwritten it: ${back}`); }
      await finish(c, hang); const last = c.passed.at(-1).text.split("\n").at(-1); if (want) { assert.ok(has(last, want) && !has(last, gone), `${t}: ${c.all()}`); if (!/pump/.test(t)) assert.ok(has(last, ADD), `${t}: the addition is missing in ${last}`); if (!hang) assert.ok(c.yes() && !has(c.yes(), gone), t); } else { assert.equal(c.yes(), "", t); assert.ok(has(c.all(), REPORT) && has(c.all(), ADD), t); }
    }
  });
}
test("the report has changed by button while a question is open: the model is asked again about the new report, once, also if the caller hangs up then", async () => {
  for (const hang of [false, true]) {
    const said = [], passed = [], asked = []; const talk = makeTalk({ id: "c", places: PLACES, line: { say: async (t) => { said.push(t); }, hush() {}, prepare() {}, finish: async () => null }, pass: async (p) => { passed.push(p); return { ok: true, chain: "e" }; },
      sorter: (o) => { asked.push([o.draft, o.text]); const first = asked.length === 1; return new Promise((ok) => setTimeout(() => ok({ report: first ? REPORT : null, say: first ? null : `About: ${o.draft}`, end: false, urgent: false }), first ? 0 : 3000)); } });
    talk.joined(); await pass_(250); talk.final(REPORT, true); await pass_(2000); talk.final("Who decides about that?", true); await pass_(500); talk.no(); await pass_(3500); if (hang) { const h = talk.hangUp("caller"); await pass_(20_000); await h; } else await pass_(5000);
    assert.deepEqual(asked.slice(1), [[REPORT, "Who decides about that?"], [null, "Who decides about that?"]]); if (!hang) assert.match(said.join(" "), /About: null/); assert.ok(!said.join(" ").includes(`About: ${REPORT}`)); if (hang) assert.deepEqual(passed.map((p) => [p.text, p.confirmed]), [[REPORT, false]]);
  }
});
test("what was just added isn't lost if a sentence of it begins like a question, and a correction of it is found, however late the model is", async () => {
  const REST = "The guard was gone."; for (const late of LATE) for (const hang of [false, true]) {
    for (const [add, t, want, gone] of [[`${REST} When we arrived the box was open.`, "Triavizu, not Belozu", "Triavizu guard When we arrived the box was open", "Belozu"], [`${REST} If it rains nobody comes.`, "no", "Belozu guard If it rains nobody comes", null], ["Sixty children are waiting.", "seventy, not sixty", "seventy children are waiting", "sixty"]]) {
      const c = await start(late); c.talk.final(add, true); await pass_(250); c.talk.final(t, true); await pass_(hang ? 250 : 20_000); await finish(c, hang); const last = c.passed.at(-1).text.split("\n").at(-1);
      assert.ok(has(last, want), `${late} ${hang} ${t}: lost in ${last}`); if (gone) assert.ok(!has(last, gone), `${late} ${hang} ${t}: not corrected in ${last}`);
    }
  }
});
test("the same while the desk asks for the place", async () => {
  for (const late of LATE) for (const hang of [false, true]) {
    const said = [], passed = []; let n = 0; const talk = makeTalk({ id: "c", places: PLACES, own: ["Belozu", "Triavizu"], line: { say: async (t) => { said.push(t); }, hush() {}, prepare() {}, finish: async () => null }, pass: async (p) => { passed.push(p); return { ok: true, chain: "e" }; },
      sorter: (o) => new Promise((ok) => { const w = n++ ? late : 0; if (w !== Infinity) setTimeout(() => ok({ report: [o.draft, o.text].filter(Boolean).join(" "), say: null, end: false, urgent: false }), w); }) });
    talk.joined(); await pass_(250); talk.final("The medicine is used up.", true); await pass_(2000); assert.equal(talk.view().phase, "placing"); talk.final("The guard was gone. When we arrived the box was open.", true); await pass_(250); talk.final("Triavizu", true); await pass_(250);
    assert.ok(has(said.at(-1), "medicine Triavizu guard when we arrived the box was open"), said.at(-1)); if (!hang) { talk.final("Yes.", true); await pass_(2000); } const h = talk.hangUp("caller"); await pass_(20_000); await h; assert.ok(has(passed.at(-1).text, "Triavizu guard when we arrived the box was open")); assert.equal(passed.at(-1).confirmed, !hang);
  }
});
