// Nothing that may be about somebody's health reaches the model, on any way there. The check is a script here (services/share/health.mjs has tests of its own): whatever holds the word "secret" isn't ordinary.
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { makeBrief } from "../lib/brief.mjs";
import { forModel, gateReady, isIll, maybeIll, open } from "../lib/gate.mjs";
import { aboutHealth, harmless } from "../lib/health.mjs";
import { makeMind } from "../lib/mind.mjs";
import { makeTalk } from "../lib/talk.mjs";
import { SAY } from "../lib/words.mjs";

const check = (t) => !/secret/i.test(t), soon = (ms = 30) => new Promise((r) => setTimeout(r, ms)), HELD = "The secret boy lies there.", PLAIN = "The road is blocked in Triavizu.";
/** The real mind.mjs with a client that keeps everything it is sent and takes the words as a report. */
function world(t, { last = null } = {}) {
  const spendFile = join(mkdtempSync(join(tmpdir(), "gate-")), "spend.db"); writeFileSync(spendFile, ""); const sent = [], said = [], passed = [];
  const client = { messages: { create: async (b) => { sent.push(JSON.stringify(b)); const text = JSON.parse([b.messages[0].content].flat().map((x) => x.text ?? x).join("")).just_said ?? "", asks = /\?$/.test(text); return { stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "text", text: JSON.stringify({ kind: asks ? "question" : "report", report: asks ? "" : text, urgent: false, look_up: "none", figures: null, say: asks ? "I am the campaign desk." : "", end: false, warehouse: { wish: "none", place: "", medicine: "", quantity: "" } }) }] }; } } };
  const mind = makeMind({ spendFile, client, sdk: class {}, check }); t.after(() => mind.close());
  const line = { say: async (x) => { said.push(x); }, hush() {}, prepare() {}, finish: async () => last };
  const talk = () => { const x = makeTalk({ id: "c", own: ["Triavizu"], places: ["Triavizu"], sorter: (o) => mind.turn(o), line, pass: async (p) => { passed.push(p); return { ok: true, chain: "e" }; } }); x.joined(); return x; };
  return { mind, sent, said, passed, line, talk, leaked: () => sent.filter((s) => /secret/i.test(s)).length, all: () => passed.map((p) => p.text).join(" ") };
}
const words = (t) => t.toLowerCase().match(/[a-z]+/g) ?? [], has = (all, t) => words(t).every((w) => words(all).includes(w));

test("the check itself missing, failing or answering anything but true: nothing may go", () => { for (const bad of [() => { throw new Error("x"); }, () => "true", () => 1, () => undefined, () => Promise.resolve(true), null]) assert.equal(forModel("The road is blocked.", [], bad ?? (() => null)), false); });
test("said at once: read back by the fixed rules, passed on in full, and the model never sees it", async (t) => {
  const w = world(t), c = w.talk(); await soon(); c.final(HELD, true); await soon(); assert.match(w.said.at(-1), /Which place|I heard/); await c.hangUp("caller"); assert.equal(w.sent.length, 0); assert.ok(has(w.all(), HELD));
});
test("the way stays closed for the rest of the call: additions, corrections, questions, also after it was passed on", async (t) => {
  const w = world(t), c = w.talk(); await soon(); c.final(PLAIN, true); await soon(); const before = w.sent.length; assert.ok(before > 0, "an ordinary report does go to the model");
  c.final(HELD, true); await soon(); for (const x of ["Since yesterday.", "Who are you?", "The delivery is late."]) { c.final(x, true); await soon(); } c.final("Yes.", true); await soon(); c.final("Two more since then.", true); await soon(); for (let i = 0; i < 9; i++) { c.final(`Truck number ${i} is late.`, true); await soon(12); } await c.hangUp("caller");
  assert.equal(w.sent.length, before, "nothing more was sent"); assert.ok([PLAIN, HELD, "Since yesterday.", "The delivery is late.", "Two more since then."].every((x) => has(w.all(), x)), w.all());
});
test("begun early while somebody still speaks, and the last words when hanging up", async (t) => {
  const w = world(t, { last: { text: HELD } }), c = w.talk(); await soon(); c.early(HELD); await soon(); await c.hangUp("caller"); assert.equal(w.leaked(), 0); assert.ok(has(w.all(), HELD));
});
test("held back while the model still works on something ordinary: the words added to it don't follow", async (t) => {
  const w = world(t), c = w.talk(); await soon(); c.final(PLAIN, true); c.final(HELD, true); await soon(60); await c.hangUp("caller"); assert.equal(w.leaked(), 0); assert.ok(has(w.all(), PLAIN) && has(w.all(), HELD), w.all());
});
test("a call to an officer: neither the report they hear nor what they say", async (t) => {
  for (const [text, says] of [[`${HELD} Shall I ask the warehouse?`, "Who said that to you?"], ["Medicine is short. Shall I ask the warehouse?", HELD]]) {
    const w = world(t), b = makeBrief({ sorter: (o) => w.mind.turn(o), item: { text, question: "Shall I ask the warehouse?", place: "Triavizu", step: { label: "Ask" } }, line: w.line, answer: async () => ({ ok: true }), ended: async () => {} }); b.joined(); await soon(); b.final(says, true); await soon(); b.final("And what else is there?", true); await soon(); assert.equal(w.sent.length, 0, says); await b.hangUp("done");
  }
});
test("each part of what the model may know closes the way by itself", () => {
  const good = { kind: "out", text: "Who are you?", draft: PLAIN, heard: [PLAIN], turns: [{ who: "caller", text: PLAIN }], brief: { sentences: [PLAIN], question: "Shall I?" } }; assert.ok(open(good, check));
  for (const bad of [{ text: HELD }, { draft: HELD }, { heard: [PLAIN, HELD] }, { turns: [{ who: "caller", text: HELD }] }, { brief: { sentences: [HELD], question: null } }, { brief: { sentences: [], question: HELD } }]) assert.equal(open({ ...good, ...bad }, check), null, JSON.stringify(bad));
});
test("a report on record: the engine's mark or the check alone is enough to keep its words back", () => {
  const c = { forModel: check }; assert.equal(harmless([], PLAIN, [], c), true); assert.equal(harmless([], HELD, [], c), false); assert.equal(harmless([{ type: "side_effect.reported" }], PLAIN, [], c), false); assert.equal(harmless([{ type: "side_effect.reported" }], PLAIN, [], c, true), false);
  const asked = [{ type: "agent.called", data: { urgent: true } }, { type: "agent.answered", data: { urgent: true } }]; assert.equal(harmless(asked, PLAIN, [], c), true, "the engine asks that about every report"); assert.equal(aboutHealth(asked, PLAIN, [], { healthOf: () => "ordinary" }), false);
  const held = [{ type: "action.proposed", data: { health: true, urgent: true } }]; assert.equal(harmless(held, PLAIN, [], c, true), false); assert.equal(aboutHealth(held, PLAIN), true);
  for (const unsure of [[{ type: "rule.skipped", data: { why: "unclear" } }], [{ type: "action.proposed", data: { health: true, urgent: "unclear" } }], [{ type: "action.proposed", data: { health: true, urgent: "unclear" } }, { type: "action.logged_only", data: { health: true } }]]) {
    assert.equal(harmless(unsure, PLAIN, [], c), false); assert.equal(harmless(unsure, PLAIN, [], c, true), true); assert.equal(harmless(unsure, HELD, [], c, true), false); assert.equal(aboutHealth(unsure, PLAIN, [], { healthOf: () => "doubtful" }), false, "the desk doesn't say that a report about medicine is about health"); }
});
test("a sign of illness: the advice to get help comes first, wherever in the call it is said, and only once", async () => {
  const ILL = "a child is unconscious there.", R = "The road is blocked in Triavizu.", ASK = "Shall I ask the warehouse for more medicine for Triavizu?";
  for (const before of [[], [R], [R, "Yes."], ["The road is blocked."], ["Who are you?"], ["warehouse"]]) for (const start of ["", "No, ", "Yes, and ", "No, not that, "]) {
    const said = [], passed = []; const c = makeTalk({ id: "c", own: ["Triavizu"], places: ["Triavizu"], depot: () => ({ places: ["Z/Triavizu"], check: async () => ({ ok: true, question: ASK, contents_hash: "h" }), send: async () => ({ ok: true, say: "Asked." }) }), line: { say: async (x) => { said.push(x); }, hush() {}, prepare() {}, finish: async () => null }, pass: async (p) => { passed.push(p); return { ok: true, chain: "e" }; } });
    c.joined(); await soon(5); for (const b of before) { if (b === "warehouse") c.warehouse(null); else c.final(b, true); await soon(5); }
    const n = said.length, name = `${before.join(" / ")} | ${start}${ILL}`; c.final(`${start}${ILL}`, true); await soon(5); assert.ok(said[n]?.startsWith(SAY.danger), `${name} -> ${said[n]}`); c.final("She has a fever.", true); await soon(5); assert.equal(said.filter((x) => x.includes(SAY.danger)).length, 1, name);
    await c.hangUp("caller"); assert.ok(has(passed.map((p) => p.text).join(" "), ILL), name);
  }
});
test("said while the warehouse question is open: kept, and read back once that is settled", async () => {
  const NEWS = "The bridge to our store is gone.", ASK = "Shall I ask the warehouse for more medicine for Triavizu?";
  for (const end of ["Yes.", "No.", null]) {
    const said = [], passed = [], went = []; const c = makeTalk({ id: "c", own: ["Triavizu"], places: ["Triavizu"], depot: () => ({ places: ["Z/Triavizu"], check: async () => ({ ok: true, question: ASK, contents_hash: "h" }), send: async (o) => { went.push(o); return { ok: true, say: "Asked." }; } }), line: { say: async (x) => { said.push(x); }, hush() {}, prepare() {}, finish: async () => null }, pass: async (p) => { passed.push(p); return { ok: true, chain: "e" }; } });
    c.joined(); await soon(5); c.warehouse(null); await soon(5); c.final(NEWS, true); await soon(5); assert.equal(went.length, 0); if (end) { c.final(end, true); await soon(20); assert.equal(went.length, end === "Yes." ? 1 : 0); assert.match(said.at(-1), /Which place|I heard: The bridge/); }
    await c.hangUp("caller"); assert.ok(has(passed.map((p) => p.text).join(" "), NEWS), `${end}: ${JSON.stringify(passed)}`); assert.ok(passed.every((p) => !p.confirmed));
  }
});
test("illness beside the warehouse question, a place or an amount: read back at once with everything kept before, and the warehouse isn't asked", async () => {
  for (const [own, text] of [[["Triavizu"], "child fainted"], [["Triavizu", "Belozu"], "Triavizu, a child fainted there."], [["Triavizu"], "Yes, sixty, and a child fainted."]]) {
    const said = [], passed = [], went = []; const c = makeTalk({ id: "c", own, places: ["Triavizu", "Belozu"], depot: () => ({ places: own.map((p) => `Z/${p}`), check: async () => ({ ok: true, question: "Shall I ask the warehouse for more medicine for Triavizu?", contents_hash: "h" }), send: async (o) => { went.push(o); return { ok: true, say: "Asked." }; } }), line: { say: async (x, asking) => { said.push(x); asking?.(); }, hush() {}, prepare() {}, finish: async () => null }, pass: async (p) => { passed.push(p); return { ok: true, chain: "e" }; } });
    c.joined(); await soon(5); c.warehouse(null); await soon(5); c.final("The bridge is gone.", true); await soon(5); c.final(text, true); await soon(5);
    assert.ok(said.at(-1).startsWith(SAY.danger), said.at(-1)); assert.match(c.owed().map((o) => o.text).join(" "), /bridge.*fainted/s); await c.hangUp("caller"); assert.equal(went.length, 0, text); assert.match(passed.map((p) => p.text).join(" "), /bridge.*fainted/s);
  }
});
test("the advice to get help never depends on a model: off, or failing, it comes in every case with the desk's very next sentence", async () => {
  const I = "A child is unconscious in Triavizu.", R = "The road is blocked in Triavizu.", W = null, CASES = { first: [I], "after No": [R, `No, ${I}`], added: [R, I], "after passing on": [R, "Yes.", I], beside: [W, I], "two words beside": [W, "child fainted"] };
  for (const sorter of [null, async () => { throw Object.assign(new Error("x"), { code: "failed" }); }]) for (const [name, steps] of Object.entries(CASES)) {
    const said = [], passed = []; let n = 0; const c = makeTalk({ id: "c", own: ["Triavizu"], places: ["Triavizu"], sorter, depot: () => ({ places: ["Z/Triavizu"], check: async () => ({ ok: true, question: "Shall I ask the warehouse for more medicine for Triavizu?", contents_hash: "h" }), send: async () => ({ ok: true, say: "x" }) }), line: { say: async (x, asking) => { said.push(x); asking?.(); }, hush() {}, prepare() {}, finish: async () => null }, pass: async (p) => { passed.push(p.text); return { ok: true, chain: "e" }; } });
    c.joined(); await soon(20); for (const s of steps) { n = said.length; if (s === W) c.warehouse(null); else c.final(s, true); await soon(20); }
    assert.ok(said[n]?.startsWith(SAY.danger), `${sorter ? "failing" : "off"}, ${name}: ${said[n]}`); await c.hangUp("caller"); assert.match(passed.join(" "), /unconscious|fainted/, name);
  }
});
test("a typed [name] is no pass: the check never sees the shared mark", () => {
  const seen = [], check = (x) => { seen.push(x); return "ordinary"; }; for (const w of ["This is [name], no change.", "PERSON here", "[[name]] {name} <name>"]) { isIll(w, [], check); maybeIll(w, [], check); forModel(w, [], (x) => { seen.push(x); return true; }); }
  assert.ok(seen.length >= 9); for (const x of seen) assert.doesNotMatch(x, /\[name\]|PERSON|[[\]{}<>]/); assert.equal(maybeIll("This is [name], no change."), true);
});
test("the shared health check is there, and a copy without it, or without a file it needs, says so instead of keeping quiet", async () => {
  assert.equal(gateReady(), true); const root = mkdtempSync(join(tmpdir(), "gate-")), lib = join(root, "platform/call/lib"), share = join(root, "services/share"); mkdirSync(lib, { recursive: true }); mkdirSync(share, { recursive: true }); cpSync(join(import.meta.dirname, "../lib/gate.mjs"), join(lib, "gate.mjs"));
  const none = await import(join(lib, "gate.mjs")); assert.equal(none.gateReady(), false); assert.equal(none.forModel("The road is open."), false); assert.equal(none.maybeIll("The road is open."), true);
  writeFileSync(join(share, "health.mjs"), 'import { WORDS } from "./health-words.mjs";\nexport const forModel = () => WORDS;\n'); assert.equal((await import(`${join(lib, "gate.mjs")}?half`)).gateReady(), false);
});
