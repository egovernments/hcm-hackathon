// The desk calls somebody: it tells the collected report, sentence by sentence, asks its question and takes one answer. The words come from the engine; here nothing is added to them.
// It has the same form towards the line and the page as lib/talk.mjs. `answer(which, by)` hands the answer to the engine, `ended()` says that there was none.
import { makeJudge } from "./judge.mjs";
import { yesEar } from "./ear.mjs";
import { asks, clear, maybeOwn, ownSpeech, ownWords, SAY, wantsAgain, yesWithAmount } from "./words.mjs";

export const WAIT = { answer: 10_000, buttons: 60_000, bye: 1200 };
/** The fixed sentences of engine/agents/spoken.mjs, made as sound beforehand (speech/make.mjs). They stand here because a release of this page doesn't carry the agents; a test compares the two. */
export const ASIDE = {
  again_brief: "I'll say it again.",
  unclear: "I didn't understand that. Please answer the question, or say: again.",
  unclear_plain: "I didn't understand that. If you have understood the report, please say so, or say: again.",
  no_answers: "I can't answer questions right now.",
  asked: "I can't answer questions right now. Please answer the question, or say: again.",
  asked_plain: "I can't answer questions right now. If you have understood the report, please say so, or say: again.",
  amount: "I can only ask without an amount. Shall I ask without it?",
  silent_step: "I didn't hear an answer. The question stays on your page. Goodbye.",
  silent_plain: "I didn't hear an answer. The report stays on your page. Goodbye.",
};
const words = (t) => t.toLowerCase().replace(/['’]/g, "").split(/[^\p{L}]+/u).filter(Boolean);
const NOT = /\b(?:no|nope|nah|not|never|hardly|barely|nobody|wait|moment|but|\p{L}+nt)\b/u, GOT = /\b(understood|got it|i understand|i have understood)\b/, FINE = /\b(ok|okay|alright|all right|fine|thanks|thank you|yes|yeah|yep)\b/;
/**
 * -> "yes", "no", "understood", "again", "amount" or null. For a proposed step only a clear answer counts (lib/words.mjs): "What happens if I say yes?" asks something. "amount": a yes with a number in it, which the request can't carry.
 * question: the desk's own question; its words may stand beside the answer ("Yes, for Triavizu").
 */
export function meaning(text, step, question = "") {
  if (wantsAgain(text)) return "again"; if (asks(text)) return null; const t = words(text).join(" "), no = NOT.test(t);
  if (step) return clear(text, question) ?? (yesWithAmount(text) ? "amount" : null) ?? (!no && GOT.test(t) ? "understood" : null);
  return no ? null : GOT.test(t) || FINE.test(t) ? "understood" : null;
}
export const sentences = (t) => String(t ?? "").split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);

export function makeBrief({ line, item, answer, sorter = null, log = () => {}, ended: noAnswer, clean = (t) => t, wait = WAIT, changed: tell = () => {}, note = () => {}, timers = { set: setTimeout, clear: clearTimeout } }) {
  const question = sentences(item.question), all = sentences(item.text), from = Math.max(0, all.length - question.length), step = item.step ?? null, choices = step ? ["yes", "no"] : ["understood"];
  let phase = "calling", at = -1, turn = 0, timer = null, asked = 0, partial = "", callerTalks = false, aside = null, own = "", ownUntil = 0, result = null, error = null, over = null, closing = null, waiting = null, dropped = false, sorry = false, told = false;
  const ear = yesEar(() => ({ key: "item", text: all.at(-1) ?? "" })); let counts = false;
  const speech = ownSpeech(), said = []; // the whole conversation, for reading along
  const judge = sorter && makeJudge({ turn: sorter, log, now: () => ({ kind: "in", draft: null, turns: said.slice(-9, -1), brief: { sentences: all, question: item.question || null }, decides: Boolean(step), places: [item.place], heard: said.filter((s) => s.who === "caller").map((s) => s.text) }) });
  const live = () => !closing, still = () => timers.clear(timer), after = (ms, what) => { still(); timer = timers.set(what, ms); };
  async function speak(text, next = null, isQuestion = false) { const mine = turn; speech.says(text, Date.now() < ownUntil); const asks = ear.says(text, isQuestion), asking = () => { if (mine === turn) asks(); }; own = text; ownUntil = Infinity; said.push({ who: "desk", text }); tell(); const p = line.say(text, asking); if (next) line.prepare?.(next); try { await p; } catch { /* it stands on the screen */ } asking(); }
  /** One sentence after the other. A newer start ends an older one. */
  async function tellAll(first = null, start = 0) {
    const mine = ++turn; still(); asked = 0; phase = "telling"; at = start - 1;
    if (first) { aside = first; await speak(first, all[start]); if (mine !== turn) return; } aside = null;
    for (let i = start; i < all.length; i++) { at = i; if (i >= from) phase = "asking"; await speak(all[i], all[i + 1], i >= from); if (mine !== turn) return; }
    phase = "asking"; at = all.length; ownUntil = Date.now() + 1500; if (dropped) return notHeard(); listen();
  }
  const listen = () => { tell(); after(error ? wait.buttons : wait.answer, () => { if (callerTalks) return listen(); if (++asked > 1 || error) return goodbye(); say(item.question || all.at(-1)); }); };
  /** Asked twice and no answer: the desk says that the question stays, and hangs up. */
  async function goodbye() { const mine = ++turn; still(); aside = step ? ASIDE.silent_step : ASIDE.silent_plain; await speak(aside); if (mine === turn) hangUp("silent"); }
  async function say(text) { const mine = ++turn; still(); aside = text; await speak(text); if (mine !== turn) return; ownUntil = Date.now() + 1500; if (dropped) return notHeard(); listen(); }
  /** Words were taken for the desk's own voice, and nothing comes after them any more: it asks once, and not again until it has heard somebody, or its own echo would keep it asking. */
  function notHeard() { tell(); if (ownUntil === Infinity) { if (phase === "asking") dropped = true; return; } dropped = false; if (phase !== "asking" || result || !live()) return; if (sorry) return listen(); sorry = true; void say(item.question ? `${SAY.sorry} ${item.question}` : SAY.sorry); }
  const quiet = () => { turn++; ownUntil = Math.min(ownUntil, Date.now() + 1500); line.hush(); };
  async function choose(which, by) {
    if (!live() || phase === "answering" || result || phase === "calling" || !["yes", "no", "understood"].includes(which) || (!step && which !== "understood")) return;
    quiet(); still(); judge?.drop(); phase = "answering"; error = null; aside = null; tell(); note("answered", { by });
    waiting = answer(which, by).catch(() => ({ ok: false, later: true })); const r = await waiting; waiting = null;
    if (!r.ok && r.later) { error = r.reason ?? "Your answer didn't get through."; phase = "asking"; if (live()) listen(); return tell(); }
    result = r.ok ? { answer: which, by, say: r.say ?? null } : { over: true, say: r.reason ?? "This call is over." }; phase = "answered"; tell(); if (!live()) return;
    const mine = ++turn; for (const s of sentences(result.say)) { await speak(s); if (mine !== turn) return; } after(wait.bye, () => hangUp("done"));
  }
  function again() { if (!live() || result || ["calling", "answering"].includes(phase)) return; quiet(); void tellAll(ASIDE.again_brief); }
  /** The listener asks something instead of answering. The desk answers it, and goes on where it was: with the rest of the report, or with its open question. Nothing here can say yes or no for them. */
  async function reply(text, instead) {
    quiet(); still(); let moment = null; const from = phase === "telling" ? Math.max(0, at) : null, mine = turn, slow = timers.set(() => { if (live() && judge.open && !callerTalks && mine === turn) moment = speak(SAY.moment); }, wait.moment ?? 1500), asking = judge.ask(text); tell();
    const got = await asking; timers.clear(slow); if (!got || !live() || result || phase === "answering") return; await moment; if (!live() || result || phase === "answering") return;
    const words = got.result?.say; if (!words) return instead(); if (from !== null) return void tellAll(words, from);
    return void say(step ? `${words} ${item.question}` : words);
  }
  function heard(raw, typed = false) {
    const text = clean(raw).trim(), itself = speech.lone(text, ownUntil === Infinity, Date.now() < ownUntil) && !asks(text); partial = ""; callerTalks = false; speech.over(); counts = ear.ends();
    if (!text || result || phase === "answering") return tell();
    if (!typed && ((Date.now() < ownUntil && ownWords(text, own)) || itself)) return notHeard(); dropped = sorry = false;
    said.push({ who: "caller", text }); const m = meaning(text, step, item.question); if (m === "again") return again();
    if (phase === "telling") { const on = () => { const first = asks(text) && !told; told ||= first; quiet(); void tellAll(first ? ASIDE.no_answers : null, Math.max(0, at)); }; return m || text.split(/\s+/).length <= 2 ? tell() : judge ? void reply(text, on) : asks(text) && !told ? on() : tell(); } // once in a call: its own echo could sound like a question // a yes before the question is an answer to nothing
    if (m === "amount") { quiet(); return void say(ASIDE.amount); }
    if (m && m !== "no" && !counts) { quiet(); return void say(item.question || all.at(-1)); } // it came into another sentence, or before the question
    if (m) return void choose(m, "voice"); const unclear = () => { quiet(); void say(asks(text) ? (step ? ASIDE.asked : ASIDE.asked_plain) : step ? ASIDE.unclear : ASIDE.unclear_plain); };
    if (judge && text.split(/\s+/).length > 2) return void reply(text, unclear); unclear();
  }
  function hangUp(why) {
    return closing ??= (async () => { still(); quiet(); judge?.drop(); over = why; if (phase !== "answered") phase = "ending"; tell(); try { await line.finish(); } catch { /* the line is gone anyway */ } if (waiting) await waiting; if (!result) await noAnswer().catch(() => {}); phase = "over"; tell(); })();
  }
  return {
    joined() { if (phase === "calling" && live()) void tellAll(); }, started() { if (live()) { callerTalks = true; ear.begins(); speech.begins(ownUntil === Infinity); tell(); } }, partial(t) { if (live()) { callerTalks = true; ear.begins(); speech.begins(ownUntil === Infinity); partial = Date.now() < ownUntil && maybeOwn(clean(t), own) ? "" : clean(t).trim(); tell(); } },
    early(t) { if (judge && live() && ["telling", "asking"].includes(phase) && !meaning(clean(t), step, item.question) && !(Date.now() < ownUntil && maybeOwn(clean(t), own)) && t.split(/\s+/).length > 2) judge.early(clean(t).trim()); }, final(t, typed = false) { if (!live() || phase === "calling") return false; heard(t, typed); return true; }, nothing() { callerTalks = false; speech.over(); ear.ends(); partial = ""; }, deaf() { callerTalks = false; error = "The desk can't hear you any more. Please press a button."; tell(); },
    choose, again, hangUp, yes: () => choose("yes", "button"), no: () => choose("no", "button"), owed: () => [], settled() {},
    view: () => ({ incoming: true, phase, sentences: all, question_from: from, at, aside, choices, step: step && { label: step.label }, report: item.report ?? null, place: item.place, since: item.since ?? null, partial, caller_talks: callerTalks, ...(judge && { thinking: Boolean(judge.open) }), result, error, ended: over, said: said.slice(-200), sent: [] }),
  };
}
