// The desk calls somebody: it tells the collected report, sentence by sentence, asks its question and takes one answer. The words come from the engine; here nothing is added to them.
// It has the same form towards the line and the page as lib/talk.mjs. `answer(which, by)` hands the answer to the engine, `ended()` says that there was none.
import { echo, maybeOwn, wantsAgain } from "./words.mjs";

export const WAIT = { answer: 10_000, buttons: 60_000, bye: 1200 };
/** The fixed sentences of engine/agents/spoken.mjs, made as sound beforehand (speech/make.mjs). They stand here because a release of this page doesn't carry the agents; a test compares the two. */
export const ASIDE = {
  again_brief: "I'll say it again.",
  unclear: "I didn't understand that. Please say yes, no, or say it again.",
  unclear_plain: "I didn't understand that. Please say understood, or say it again.",
  silent_step: "I didn't hear an answer. The question stays on your page. Goodbye.",
  silent_plain: "I didn't hear an answer. The report stays on your page. Goodbye.",
};
const words = (t) => t.toLowerCase().replace(/['’]/g, "").split(/[^\p{L}]+/u).filter(Boolean);
const NO = new Set("no nope nah not dont wait stop never".split(" ")), YES = new Set("yes yeah yep yup".split(" ")), GOT = /\b(understood|got it|i understand|i have understood)\b/, FINE = /\b(ok|okay|alright|all right|fine|thanks|thank you|yes|yeah|yep)\b/;
/** -> "yes", "no", "understood", "again" or null. For a proposed step only a clear yes counts: "okay" may just mean "I hear you". A no beside a yes is no yes. */
export function meaning(text, step) {
  if (wantsAgain(text)) return "again"; const w = words(text), t = w.join(" "), no = w.some((x) => NO.has(x)), yes = w.some((x) => YES.has(x));
  if (step) return no && yes ? null : no ? (w.length <= 6 ? "no" : null) : yes ? "yes" : GOT.test(t) ? "understood" : null;
  return no ? null : GOT.test(t) || FINE.test(t) ? "understood" : null;
}
export const sentences = (t) => String(t ?? "").split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);

export function makeBrief({ line, item, answer, ended: noAnswer, clean = (t) => t, wait = WAIT, changed: tell = () => {}, note = () => {}, timers = { set: setTimeout, clear: clearTimeout } }) {
  const question = sentences(item.question), all = sentences(item.text), from = Math.max(0, all.length - question.length), step = item.step ?? null, choices = step ? ["yes", "no"] : ["understood"];
  let phase = "calling", at = -1, turn = 0, timer = null, asked = 0, partial = "", callerTalks = false, aside = null, own = "", ownUntil = 0, result = null, error = null, over = null, closing = null, waiting = null;
  const said = []; // the whole conversation, for reading along
  const live = () => !closing, still = () => timers.clear(timer), after = (ms, what) => { still(); timer = timers.set(what, ms); };
  async function speak(text, next = null) { own = text; ownUntil = Infinity; said.push({ who: "desk", text }); tell(); const p = line.say(text); if (next) line.prepare?.(next); try { await p; } catch { /* it stands on the screen */ } }
  /** One sentence after the other. A newer start ends an older one. */
  async function tellAll(first = null) {
    const mine = ++turn; still(); asked = 0; phase = "telling"; at = -1;
    if (first) { aside = first; await speak(first, all[0]); if (mine !== turn) return; } aside = null;
    for (let i = 0; i < all.length; i++) { at = i; if (i >= from) phase = "asking"; await speak(all[i], all[i + 1]); if (mine !== turn) return; }
    phase = "asking"; at = all.length; ownUntil = Date.now() + 1500; listen();
  }
  const listen = () => { tell(); after(error ? wait.buttons : wait.answer, () => { if (callerTalks) return listen(); if (++asked > 1 || error) return goodbye(); say(item.question || all.at(-1)); }); };
  /** Asked twice and no answer: the desk says that the question stays, and hangs up. */
  async function goodbye() { const mine = ++turn; still(); aside = step ? ASIDE.silent_step : ASIDE.silent_plain; await speak(aside); if (mine === turn) hangUp("silent"); }
  async function say(text) { const mine = ++turn; still(); aside = text; await speak(text); if (mine !== turn) return; ownUntil = Date.now() + 1500; listen(); }
  const quiet = () => { turn++; ownUntil = Math.min(ownUntil, Date.now() + 1500); line.hush(); };
  async function choose(which, by) {
    if (!live() || phase === "answering" || result || phase === "calling" || !["yes", "no", "understood"].includes(which) || (!step && which !== "understood")) return;
    quiet(); still(); phase = "answering"; error = null; aside = null; tell(); note("answered", { by });
    waiting = answer(which, by).catch(() => ({ ok: false, later: true })); const r = await waiting; waiting = null;
    if (!r.ok && r.later) { error = r.reason ?? "Your answer didn't get through."; phase = "asking"; if (live()) listen(); return tell(); }
    result = r.ok ? { answer: which, by, say: r.say ?? null } : { over: true, say: r.reason ?? "This call is over." }; phase = "answered"; tell(); if (!live()) return;
    const mine = ++turn; for (const s of sentences(result.say)) { await speak(s); if (mine !== turn) return; } after(wait.bye, () => hangUp("done"));
  }
  function again() { if (!live() || result || ["calling", "answering"].includes(phase)) return; quiet(); void tellAll(ASIDE.again_brief); }
  function heard(raw) {
    const text = clean(raw).trim(), talking = ownUntil === Infinity; partial = ""; callerTalks = false;
    if (!text || result || phase === "answering" || (Date.now() < ownUntil && (echo(text, own) || (talking && maybeOwn(text, own))))) return tell();
    said.push({ who: "caller", text }); const m = meaning(text, step); if (m === "again") return again();
    if (phase === "telling") return tell(); // a yes before the question is an answer to nothing
    if (m) return void choose(m, "voice"); quiet(); void say(step ? ASIDE.unclear : ASIDE.unclear_plain);
  }
  function hangUp(why) {
    return closing ??= (async () => { still(); quiet(); over = why; if (phase !== "answered") phase = "ending"; tell(); try { await line.finish(); } catch { /* the line is gone anyway */ } if (waiting) await waiting; if (!result) await noAnswer().catch(() => {}); phase = "over"; tell(); })();
  }
  return {
    joined() { if (phase === "calling" && live()) void tellAll(); }, started() { if (live()) { callerTalks = true; tell(); } }, partial(t) { if (live()) { callerTalks = true; partial = Date.now() < ownUntil && maybeOwn(clean(t), own) ? "" : clean(t).trim(); tell(); } },
    early() {}, final(t) { if (!live() || phase === "calling") return false; heard(t); return true; }, nothing() { callerTalks = false; partial = ""; }, deaf() { callerTalks = false; error = "The desk can't hear you any more. Please press a button."; tell(); },
    choose, again, hangUp, yes: () => choose("yes", "button"), no: () => choose("no", "button"), owed: () => [], settled() {},
    view: () => ({ incoming: true, phase, sentences: all, question_from: from, at, aside, choices, step: step && { label: step.label }, report: item.report ?? null, place: item.place, since: item.since ?? null, partial, caller_talks: callerTalks, result, error, ended: over, said: said.slice(-200), sent: [] }),
  };
}
