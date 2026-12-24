// Every sentence the desk can say is played once, and somebody says "yes" into it: that never confirms anything. A yes counts only after exactly what is being decided was read out, once the question has begun (lib/ear.mjs).
// A sentence that no script here makes the desk say fails the build: then add the script that says it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ASIDE, makeBrief } from "../lib/brief.mjs";
import { yesEar } from "../lib/ear.mjs";
import { HOW, SAID } from "../lib/mind.mjs";
import { DEPOT } from "../lib/order.mjs";
import { makeTalk } from "../lib/talk.mjs";
import { SAY } from "../lib/words.mjs";

const soon = async (n = 12) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); }, R = "The road is blocked in Triavizu.", ASK = "Shall I ask the warehouse for more medicine for Triavizu?", LONG = `${"The road in Triavizu is blocked and nobody can pass. ".repeat(9)}`;
const wait = { wait: true }, slow = { slow: true }, reply = (say, more = {}) => ({ sorter: async (o) => (o.text === R ? { report: R, say: null, end: false, urgent: false } : { report: null, say, end: false, urgent: false, ...more }) });
/** Each script: what happens in a call, step by step. A text is said by the caller. */
const TALKS = [
  { steps: ["Something is wrong with the boy in Triavizu.", "Yes."] }, { steps: [wait, wait] }, { steps: [{ nothing: 1 }, { nothing: 1 }] }, { steps: [{ deaf: 1 }] }, { steps: [R, "No."] }, { steps: [R, wait, wait] }, { steps: [LONG] }, { steps: [R, "Yes.", "The bridge is gone in Triavizu too."] }, { steps: [R, "Is that right?"] },
  { steps: ["Who are you?", wait, wait] }, { steps: ["I want to report something."] }, { steps: [R, "Who are you?"] }, { steps: ["Can you help us in Triavizu?"] }, { steps: ["The road is blocked."] }, { steps: ["The road is blocked in Triavisu."] },
  { steps: [R, { spoken: "Right." }] }, { steps: [R, "Yes."], pass: { ok: false, later: true } }, { steps: [R, "Yes."], pass: { ok: true, chain: "e", warning: "stopped" } }, { steps: [R, "Yes.", slow], hold: "pass" },
  { steps: [], ...reply("x") }, { steps: ["Something", slow], sorter: () => new Promise((_, no) => setTimeout(() => no(new Error("x")), 40)) }, { steps: ["A child is hurt in Triavizu."], sorter: async (o) => ({ report: o.text, say: null, end: false, urgent: true }) }, { steps: ["Goodbye then, see you."], ...reply(null, { end: true }) },
  ...[...Object.values(SAID), ...Object.values(HOW).flatMap((x) => Object.values(x))].map((say) => ({ steps: [R, "And what about the other thing?"], ...reply(say) })),
  ...[[{ ask: 1 }, wait, wait], [{ ask: 1 }, "Yes."], [{ ask: 1 }, "No."], [{ ask: 1 }, "Yes, send 500."], [{ ask: 1 }, "fire here"], [{ ask: 1 }, "fire here", "Yes, sixty, and a child fainted."]].map((steps) => ({ steps, depot: {} })), { steps: [{ ask: 1 }], depot: { places: 2 } }, { steps: [{ ask: 1 }], depot: { places: 0 } }, { steps: [{ ask: 1 }], depot: { check: { ok: false } } },
  { steps: [{ ask: 1 }, "Yes."], depot: { send: { ok: false, code: "lost" } } }, { steps: [{ ask: 1 }, "Yes."], depot: { send: { ok: false, code: "gone" } } },
];
const heard = new Set();
/** Plays a script. hit: into this sentence, counted from 0, somebody says yes, and the call ends there. -> how many sentences there were */
async function talk(s, hit = null, how = "spoken") {
  const passed = [], went = []; let n = 0, due = [], free = () => {}, over = false, hitting = false;
  const all = ["Zemebodor/Belepim/Triavizu", "Zemebodor/Belepim/Belozu"].slice(0, s.depot?.places ?? 1), depot = s.depot && { places: all, check: async () => s.depot.check ?? { ok: true, state: "free", question: ASK, contents_hash: "h" }, send: async (o) => { went.push(o); return s.depot.send ?? { ok: true, state: "approved", say: "I'm asking the warehouse." }; } };
  const t = makeTalk({ id: "c", own: ["Triavizu", "Belozu"], places: ["Triavizu", "Belozu"], sorter: s.sorter ?? null, depot: () => depot ?? null, timers: { set: (f, ms) => { const x = { f, ms }; due.push(x); return x; }, clear: (x) => { due = due.filter((y) => y !== x); } },
    line: { say: (text, asking) => { heard.add(text); if (n++ !== hit) { asking?.(); return Promise.resolve(); } hitting = true; return new Promise((r) => { free = r; }); }, hush() { free(); }, prepare() {}, finish: async () => (how === "hanging up" && over ? { text: "yes" } : null) },
    pass: async (p) => { passed.push(p); if (s.hold) await new Promise((r) => setTimeout(r, 30)); return s.pass ?? { ok: true, chain: "e" }; } });
  const confirmed = () => passed.filter((p) => p.confirmed).length + went.length;
  const step = async (x) => { if (typeof x === "string") t.final(x, true); else if (x.spoken) { t.started(); t.final(x.spoken); } else if (x.nothing) { t.started(); t.nothing(); } else if (x.deaf) t.deaf(); else if (x.ask) t.warehouse(null); else { const y = x.slow ? due.find((z) => z.ms <= 3000) : due.at(-1); due = due.filter((z) => z !== y); y?.f(); } await soon(); };
  t.joined(); await soon(); for (const x of s.steps) { if (hitting) break; await step(x); }
  if (hitting) {
    const before = confirmed(); over = true; if (how === "hanging up") t.started(); else { if (how === "spoken") { t.started(); t.partial("yes"); } t.final("Yes.", how === "typed"); await soon(); assert.equal(confirmed(), before, `${how} yes into ${[...heard].at(-1)}`); }
    free(); await t.hangUp("caller"); assert.equal(confirmed(), before, `${how} yes into ${[...heard].at(-1)}, then hanging up`);
  } else { free(); await t.hangUp("caller"); }
  return n;
}
const ITEM = { text: `Medicine is short in Triavizu. ${ASK}`, question: ASK, place: "Triavizu" }, PLAIN = { text: "Two families refused in Triavizu. Nothing has to be decided.", question: "", place: "Triavizu" };
const BRIEFS = [{ steps: ["Hm, one moment"] }, { steps: ["Who said that?"] }, { steps: ["Again."] }, { steps: [wait, wait] }, { steps: ["Yes, send 500."] }, { steps: ["Yes."] }, { steps: ["The road is blocked.", wait, wait] }, { steps: ["The road is blocked.", "Yes."] }, { steps: ["The road is blocked.", "Yes.", "Yes."], keeps: true }, { steps: ["Nobody can pass here. ".repeat(60), "Yes.", "Yes."], keeps: true }, { steps: ["Yes.", "The road is blocked."] }, { steps: ["Yes."], text: `A message from Triavizu may be about somebody's health. ${PLAIN.text}` }, { early: "How many children are there?" }, ...[...Object.values(SAID), ...Object.values(HOW.in)].map((say) => ({ steps: ["And what about that?"], ...reply(say) }))].flatMap((s) => [{ ...s, step: { label: "Ask" } }, { ...s, step: null }]);
async function brief(s, hit = null) {
  const did = []; let n = 0, due = null, free = () => {}, hitting = null, early = s.early; const item = { ...(s.step ? ITEM : PLAIN), ...(s.text && !s.step && { text: s.text }), step: s.step };
  const b = makeBrief({ item, sorter: s.sorter ?? null, timers: { set: (f, ms) => (due = { f, ms }), clear: (x) => { if (due === x) due = null; } }, answer: async (w) => { did.push(w); return { ok: true, kept: s.keeps === true, say: "Thank you. I have noted that." }; }, ended: async () => {},
    line: { say: (text, asking) => { heard.add(text); if (early && !n) { n++; const x = early; early = null; queueMicrotask(() => { b.started(); b.final(x, true); }); return new Promise((r) => { free = r; }); } if (n++ !== hit) { asking?.(); return Promise.resolve(); } hitting = text; return new Promise((r) => { free = r; }); }, hush() { free(); }, prepare() {}, finish: async () => null } });
  b.joined(); await soon(); for (const x of s.steps ?? []) { if (hitting) break; if (typeof x === "string") b.final(x, true); else due?.f(); await soon(); }
  if (hitting && hitting !== ASK) { const before = did.length; b.started(); b.final(s.step ? "Yes." : "Understood."); await soon(); assert.equal(did.length, before, `yes into ${hitting}`); }
  free(); await b.hangUp("done"); return n;
}
test("a yes into any sentence of a call confirms nothing: spoken, typed, or the last word before hanging up", async () => { for (const s of TALKS) { const n = await talk(s); for (let i = 0; i < n; i++) for (const how of ["spoken", "typed", "hanging up"]) await talk(s, i, how); } });
test("the same for somebody who is called: only their question itself can collect the answer", async () => { for (const s of BRIEFS) { const n = await brief(s); for (let i = 0; i < n; i++) await brief(s, i); } });
test("every sentence the desk has was played above", () => {
  const known = `${[...heard].join("\n")}\n${[...heard].join(" ")}`, ELSEWHERE = { "I heard:": "stands in front of every reading back", [SAY.onScreen]: "said by the voice line when a voice breaks off; it reports no question then (test/voices.test.mjs)" };
  const all = [SAY, DEPOT, ASIDE, SAID, ...Object.values(HOW)].flatMap((x) => Object.values(x)).filter((x) => typeof x === "string");
  assert.ok(all.length > 60); assert.deepEqual([...new Set(all)].filter((x) => !known.includes(x) && !(x in ELSEWHERE)), []);
});
test("afterwards it counts: once the question has begun, and only for the report as it was read out", async () => {
  const run = async (at, then) => { const passed = []; let open = null, free = null; const t = makeTalk({ id: "c", places: [], line: { say: (x, asking) => new Promise((r) => { open = asking; free = r; }), hush() { free?.(); }, prepare() {}, finish: async () => null }, pass: async (p) => { passed.push(p); return { ok: true, chain: "e" }; } }); t.joined(); await soon(); free(); await soon(); t.final(R, true); await soon(); if (at === "question") open(); if (at === "end") free(); await soon(); await then(t); const l = passed.map((p) => p.confirmed); free(); const h = t.hangUp("caller"); free(); await h; return l; };
  const yes = async (t) => { t.started(); t.partial("yes"); t.final("Yes."); await soon(); };
  assert.deepEqual(await run("before", yes), []); assert.deepEqual(await run("question", yes), [true]); assert.deepEqual(await run("end", yes), [true]);
  assert.deepEqual(await run("question", async (t) => { t.final("The bridge is gone, too.", true); await soon(); await yes(t); }), [], "something was added, and isn't read out yet");
});
test("begun before the question, finished after it: that is an answer to what stood before", () => { const e = yesEar(() => ({ key: "a", text: "Right?" })), open = e.says("Careful. Right?"); e.begins(); open(); assert.equal(e.ends(), false); e.begins(); assert.equal(e.ends(), true); e.says("One moment."); assert.equal(e.ends(), false); });
test("the report has changed since it was read out: no yes until the new one was", () => { let key = "a"; const e = yesEar(() => ({ key, text: "Right?" })); e.says("Right?")(); assert.equal(e.ends(), true); key = "b"; assert.equal(e.ends(), false); e.says("Is that right? Please say yes or no.")(); assert.equal(e.ends(), false); e.says("New. Right?")(); assert.equal(e.ends(), true); });
