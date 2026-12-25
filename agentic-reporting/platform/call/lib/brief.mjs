// The desk calls somebody: it tells the collected report, sentence by sentence, asks its question and takes one answer. The words come from the engine; here nothing is added to them.
// It has the same form towards the line and the page as lib/talk.mjs. `answer(which, by, own)` hands the answer to the engine, `ended(own)` says that there was none. own: { words, typed }, what the officer said beyond the answer, or null; `kept: true` comes back only when the engine has stored it.
import { makeJudge } from "./judge.mjs";
import { yesEar } from "./ear.mjs";
import { isIll, maybeIll } from "./gate.mjs";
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
  counts: "Only your yes or no goes to the warehouse.",
  more_than: "I heard more than a yes or no.",
  silent_step: "I didn't hear an answer. The question stays on your page. Goodbye.",
  silent_plain: "I didn't hear an answer. The report stays on your page. Goodbye.",
  unclear_end_step: "I heard you, but I couldn't take it as an answer. The question stays on your page. Goodbye.",
  unclear_end_plain: "I heard you, but I couldn't take it as an answer. The report stays on your page. Goodbye.",
  understood_only: "I have noted that you have understood.",
  words_noted: "I have also noted what else you said.",
  words_partly: "I have noted only the first part of what else you said. Please write the rest in Campaign live.",
  not_passed: "What else you said isn't passed on. Please write it in Campaign live, or call the desk and report it.",
  late: "What you said just now isn't passed on. Please write it in Campaign live, or call the desk and report it.",
  health_open: "The question about health stays open until you answer it in Campaign live.",
};
const words = (t) => t.toLowerCase().replace(/['’]/g, "").split(/[^\p{L}]+/u).filter(Boolean);
const NOT = /\b(?:no|nope|nah|not|never|hardly|barely|nobody|wait|moment|but|\p{L}+nt)\b/u, GOT = /\b(understood|got it|i understand|i have understood)\b/, FINE = /\b(noted|i have|i do|ok|okay|alright|all right|fine|thanks|thank you|yes|yeah|yep)\b/;
const YES_NO = new Set("yes yeah yep no nope okay ok understood".split(" "));
/** Somebody is on it: I, we or a colleague, now, without a condition or a request. To a mere notice that is an answer. Whole sentences only; everything else is asked again. */
const DOES = "(?:looking (?:after|into)|taking care of|dealing with|handling|on (?:it|my way|our way|his way|her way|the way))", GOES = "(?:check|have a look(?: at)?|read|go(?: there)?|look (?:after|into)|take care of|deal with|handle|visit)", REST = "(?: (?:it|this|that|them|him|her|there|now|already|today|right away|at once|to (?:him|her|them|it)|the (?:child|family|children|report|matter)))*";
const ON_IT = new RegExp(`^(?:(?:yes|ok|okay|alright|good|fine|thanks|thank you|well|so) )*(?:(?:im|i am|were|we are|(?:my|our) (?:colleague|team|nurse) is|(?:the|a) (?:nurse|doctor|health worker|team) is) (?:already |now )?${DOES}${REST}|(?:ill|i will|we will) (?:now )?${GOES}${REST}|will do|(?:the|a) (?:nurse|doctor|health worker) is (?:already |now )?with (?:him|her|them|the (?:child|family|patient|boy|girl))(?: (?:already|now))?|(?:the|this|that) (?:child|boy|girl|baby|patient) is (?:already |now )?(?:in|at) the (?:clinic|hospital|health cent(?:er|re))(?: (?:already|now))?)$`, "u");
/** Nothing but an answer, a greeting or a request to hear it again. Whatever isn't listed here counts as more: said once too often is better than lost. */
const ONLY = /^(?:yes|yeah|yep|yup|no|nope|nah|ok|okay|all right|alright|sure|fine|good|right|correct|thanks|thank you(?: very much)?|please(?: do(?: it| that| so)?)?|do (?:it|that|so)|go ahead|(?:i |i have |ive )?understood(?: (?:it|that))?|i understand(?: (?:it|that))?|(?:i |ive |i have )?got it|(?:i |ive |i have )?noted|i have|i do|madam|maam|sir|for (?:calling|the (?:information|report|call))|(?:thats|that is|its|it is) (?:right|correct|fine|good|ok|okay)|hello|hi|hey|good ?bye|bye|um|uh|hm+|oh|well|so|and|again|sorry|pardon|wait|one moment|moment)(?: |$)/u;
const onlyAnswer = (t) => { let rest = t; while (rest) { const m = ONLY.exec(rest); if (!m) return rest; rest = rest.slice(m[0].length); } return ""; };
/** The engine takes this many characters of an officer's own words, once per call (its contract, 68). */
export const MOST = 1000;
/** Did somebody say more than an answer? Those words go into the story, or the desk says that they don't. question: its words may stand beside a yes or no ("Yes, for Triavizu"), but not alone, and not with a number. */
export function saysMore(text, question = "") {
  const t = words(text).join(" "), rest = onlyAnswer(t); if (/\d/.test(text)) return true; if (!rest || wantsAgain(text)) return false;
  const asked = new Set(words(question)); return rest === t || !rest.split(" ").every((w) => asked.has(w) || w === "it" || w === "them");
}
/** A piece of the desk's own closing words, word for word, however short. A lone yes or no is always the listener's. */
const partOf = (text, spoken) => { const t = words(text); return t.length > 0 && !(t.length === 1 && YES_NO.has(t[0])) && ` ${words(spoken).join(" ")} `.includes(` ${t.join(" ")} `); };
/**
 * After the answer: is it the desk's own goodbye, heard back? Compared with every run of its sentences. Never if one of the two has a "not" and the other hasn't, or if it names a place the desk didn't:
 * "Ask the warehouse." after "I won't ask the warehouse." is an order. When in doubt it was the listener: a needless sentence is better than a lost order.
 */
export function goodbyeBack(text, said, names = []) {
  const t = words(text), not = NOT.test(t.join(" ")), s = sentences(said ?? ""), places = new Set([...names, ...(text.trim().match(/(?<=[^.!?]\s)\p{Lu}[\p{L}'’-]+/gu) ?? [])].flatMap((n) => words(n)).filter((w) => w !== "i" && w !== "im"));
  for (let i = 0; i < s.length; i++) for (let j = i + 1; j <= s.length; j++) {
    const run = s.slice(i, j).join(" "), own = words(run); if (NOT.test(own.join(" ")) !== not || t.some((w) => places.has(w) && !own.includes(w)) || (isIll(text) && !isIll(run))) continue;
    if (partOf(text, run) || mostlyOwn(text, run)) return true;
  }
  return false;
}
/** Does a spoken sentence consist mostly of what the desk has just said, in that order? Then it is taken for the desk's own voice, heard back with a word wrong. More than two words of its own, or a sign of illness the desk didn't name: it's the listener. */
export function mostlyOwn(text, spoken) {
  const a = words(text), b = words(spoken), n = a.length; if (n < 4 || (YES_NO.has(a[0]) && !b.includes(a[0])) || (isIll(text) && !isIll(spoken))) return false;
  const same = (part) => { let row = new Array(part.length + 1).fill(0); for (const w of a) { const next = [0]; for (let j = 1; j <= part.length; j++) next[j] = w === part[j - 1] ? row[j - 1] + 1 : Math.max(row[j], next[j - 1]); row = next; } return row.at(-1); };
  for (let k = 0; k === 0 || k + 3 < b.length; k++) { const m = same(b.slice(k, k + n + 1)); if (n - m <= 2 && m / n > 0.66) return true; } return false; // side by side, not picked from all over the report
}
/** A mere notice is understood when somebody says so, or when a whole sentence is nothing but a yes, a thank you or "I'm on it". "Thank you, please send somebody" isn't. */
const START = /^(?:(?:yes|yeah|ok|okay|alright|good|fine|thanks|thank you|well|so|oh) )*(?:(?:i have |ive |i )?(?:understood|got it|noted)|i understand)\b/u;
const HALF = /\b(?:nothing|little|half|wrong|only|part|parts|some|less|barely|badly)\b/u; // "I understand half of it"
const gotIt = (text) => { const t = words(text).join(" "); return !NOT.test(t) && !HALF.test(t) && (START.test(t) || sentences(text).some((x) => { const w = words(x).join(" "); return (FINE.test(w) && !onlyAnswer(w)) || ON_IT.test(w); })); };
/**
 * -> "yes", "no", "understood", "again", "amount" or null. For a proposed step only a clear answer counts (lib/words.mjs): "What happens if I say yes?" asks something. "amount": a yes with a number in it, which the request can't carry.
 * question: the desk's own question; its words may stand beside the answer ("Yes, for Triavizu").
 */
export function meaning(text, step, question = "") {
  if (wantsAgain(text)) return "again"; if (!step && /^\W*(?:(?:ok|okay|yes|yeah)\W+)*will do\W*$/i.test(text)) return "understood"; if (asks(text)) return null; const t = words(text).join(" "), no = NOT.test(t);
  if (step) return clear(text, question) ?? (yesWithAmount(text) ? "amount" : null) ?? (!no && GOT.test(t) ? "understood" : null);
  return gotIt(text) ? "understood" : null;
}
export const sentences = (t) => String(t ?? "").split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);

export function makeBrief({ line, item, answer, sorter = null, log = () => {}, ended: noAnswer, clean = (t) => t, wait = WAIT, changed: tell = () => {}, note = () => {}, timers = { set: setTimeout, clear: clearTimeout } }) {
  const question = sentences(item.question), all = sentences(item.text), from = Math.max(0, all.length - question.length), step = item.step ?? null, choices = step ? ["yes", "no"] : ["understood"];
  let phase = "calling", at = -1, turn = 0, timer = null, asked = 0, partial = "", callerTalks = false, aside = null, own = "", ownUntil = 0, result = null, error = null, over = null, closing = null, waiting = null, dropped = false, sorry = false, told = false, spoke = false, kept = null, late = false, unsure = false, checked = 0, warned = false, danger = false, picked = null; const beyond = [], maybe = []; // beyond: sentences that hold more than the answer; spoke: anything at all; kept: did the engine store them
  const ear = yesEar(() => ({ key: "item", text: all.at(-1) ?? "" })); let counts = false, shown = 0;
  const speech = ownSpeech(), said = []; // the whole conversation, for reading along
  const judge = sorter && makeJudge({ turn: sorter, log, now: () => ({ kind: "in", draft: null, turns: said.slice(-9, -1), brief: { sentences: all, question: item.question || null }, decides: Boolean(step), places: [item.place], heard: said.filter((s) => s.who === "caller").map((s) => s.text) }) });
  const health = item.report?.kinds?.some((k) => k.id === "health" && k.count > 0) || /somebody's health/i.test(item.text ?? "");
  const names = [item.place, ...(item.report?.items ?? []).map((x) => x.place)].filter(Boolean).flatMap((p) => String(p).split("/")); // unsure: taken for the desk's own voice, but with a word it never said
  /** The officer mentions a sign of illness: whatever the desk says next begins with the advice to get help. */
  const ill = (text) => { if (!warned && isIll(text, names)) warned = danger = true; };
  /** What goes to the engine beside the answer; with no answer, everything the officer said. */
  function ownPart(list) {
    const all = list.map((x) => x.text).join(" ").trim(); if (!all) return null;
    const cut = all.length > MOST ? all.slice(0, MOST).replace(/\s+\S*$/, "") : all; return { words: cut, typed: list.every((x) => x.typed), whole: cut === all };
  }
  /** The engine's thanks, made exact: what was noted, what wasn't, and what stays open. */
  function thanks(which, text, rest) {
    const open = health && which === "understood"; if (!text || (!rest && !open)) return text; const all = sentences(text), bye = /^goodbye/i.test(all.at(-1) ?? "") ? all.pop() : null;
    return [...all.map((x) => (which === "understood" && /\bnoted\b/.test(x) ? ASIDE.understood_only : x)), rest, rest && !warned && beyond.some((b) => maybeIll(b.text, names)) && SAY.care, open && ASIDE.health_open, bye].filter(Boolean).join(" ");
  }
  const live = () => !closing, still = () => timers.clear(timer), after = (ms, what) => { still(); timer = timers.set(what, ms); };
  async function speak(text, next = null, isQuestion = false) { if (danger && text !== SAY.moment) { danger = false; text = `${SAY.danger} ${text}`; } const mine = turn; speech.says(text, Date.now() < ownUntil); const asks = ear.says(text, isQuestion), asking = () => { if (mine === turn) asks(); }; own = text; shown = Date.now(); ownUntil = Infinity; said.push({ who: "desk", text }); tell(); const p = line.say(text, asking); if (next) line.prepare?.(next); try { await p; } catch { /* it stands on the screen */ } asking(); }
  /** One sentence after the other. A newer start ends an older one. */
  async function tellAll(first = null, start = 0) {
    const mine = ++turn; still(); asked = 0; phase = "telling"; at = start - 1;
    if (first) { aside = first; await speak(first, all[start]); if (mine !== turn) return; } aside = null;
    for (let i = start; i < all.length; i++) { at = i; if (i >= from) phase = "asking"; await speak(all[i], all[i + 1], i >= from); if (mine !== turn) return; }
    phase = "asking"; at = all.length; ownUntil = Date.now() + 1500; if (dropped) return notHeard(); listen();
  }
  const listen = () => { tell(); after(error ? wait.buttons : wait.answer, () => { if (callerTalks) return listen(); if (++asked > 1 || error) return goodbye(); say(item.question || all.at(-1)); }); };
  /** Asked twice and no answer: the desk says that the question stays, and hangs up. */
  async function goodbye() { const mine = ++turn; still(); aside = ASIDE[`${spoke ? "unclear_end" : "silent"}_${step ? "step" : "plain"}`]; await speak(aside); if (mine === turn) hangUp("silent"); }
  async function say(text) { const mine = ++turn; still(); aside = text; await speak(text); if (mine !== turn) return; ownUntil = Date.now() + 1500; if (dropped) return notHeard(); listen(); }
  /** Words were taken for the desk's own voice, and nothing comes after them any more: it asks once, and not again until it has heard somebody, or its own echo would keep it asking. */
  function notHeard() { tell(); if (ownUntil === Infinity) { if (phase === "asking") dropped = true; return; } dropped = false; if (phase !== "asking" || result || !live()) return; if (sorry) return listen(); sorry = true; void say(item.question ? `${SAY.sorry} ${item.question}` : SAY.sorry); }
  const quiet = () => { turn++; ownUntil = Math.min(ownUntil, Date.now() + 1500); line.hush(); };
  async function choose(which, by) {
    if (!live() || phase === "answering" || result || phase === "calling" || !["yes", "no", "understood"].includes(which) || (!step && which !== "understood")) return;
    quiet(); still(); judge?.drop(); picked = which; phase = "answering"; error = null; aside = null; tell(); note("answered", { by });
    const theirs = ownPart(beyond), sent = beyond.length; waiting = answer(which, by, theirs && { words: theirs.words, typed: theirs.typed }).catch(() => ({ ok: false, later: true })); const r = await waiting; waiting = null;
    if (!r.ok && r.later) { error = r.reason ?? "Your answer didn't get through."; phase = "asking"; if (live()) listen(); return tell(); }
    if (r.ok && theirs) kept = r.kept === true; const rest = beyond.length > sent ? ASIDE.not_passed : !theirs ? (unsure ? ASIDE.not_passed : null) : !kept ? ASIDE.not_passed : theirs.whole ? ASIDE.words_noted : ASIDE.words_partly;
    result = r.ok ? { answer: which, by, say: thanks(which, r.say ?? null, rest) } : { over: true, say: [r.reason ?? "This call is over.", beyond.length && ASIDE.not_passed].filter(Boolean).join(" ") }; phase = "answered"; tell(); if (!live()) return;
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
  /** Somebody said more than yes or no to the question about the warehouse: they hear what was heard and what counts, and only the next clear answer goes out. */
  function whatCounts() {
    const heard = [...maybe, ...beyond.map((b) => b.text)].join(" "); checked = beyond.length + maybe.length;
    return `${heard.length > 300 ? ASIDE.more_than : `${SAY.lead} ${heard.replace(/[\s,;:]*$/, "").replace(/([^.!?])$/, "$1.")}`} ${ASIDE.counts} ${item.question}`;
  }
  /** The words go to the engine once, with the answer. What comes after it can't go along any more, and the desk says so. */
  function afterwards(text, typed) {
    const back = step && (picked === "yes" ? /\b(?:no|nope|nah|not|never|stop|wait)\b/ : /\b(?:yes|yeah|yep)\b/).test(words(text).join(" ")); // taken back: too late, and never without a word
    const same = (picked === "yes" ? /^(?:yes|yeah|yep)\b/ : /^(?:no|nope|nah)\b/).test(words(text).join(" ")); // only beside the same answer are the question's words nothing new: "Please ask the warehouse." after a no is an order
    if (!back && !saysMore(text, same ? item.question : "")) return tell(); said.push({ who: "caller", text }); ill(text); beyond.push({ text, typed }); if (!result?.answer || late) return tell(); late = true;
    const mine = (quiet(), ++turn); still(); result.say = `${result.say ?? ""} ${ASIDE.late}`.trim(); void speak(ASIDE.late).then(() => { if (mine === turn) after(wait.bye, () => hangUp("done")); });
  }
  function heard(raw, typed = false) {
    const text = clean(raw).trim(), itself = (speech.lone(text, ownUntil === Infinity, Date.now() < ownUntil) && !asks(text)) || (!typed && Date.now() < ownUntil + 3000 && (mostlyOwn(text, said.filter((s) => s.who === "desk").slice(sorry ? -1 : -4).map((s) => s.text).join(" ")))); partial = ""; callerTalks = false; speech.over(); counts = ear.ends(); if (typed && phase === "asking" && Date.now() - shown >= (wait.read ?? 700)) counts = true; // who types has the question in front of them, like somebody pressing a button; only not in the moment in which the desk says something new
    if (!text) return tell(); const echo = !typed && (Date.now() < ownUntil && ownWords(text, own)); if (result || phase === "answering") return (result ? !typed && goodbyeBack(text, result.say, names) : echo || itself) ? tell() : afterwards(text, typed);
    if (echo || (!typed && itself)) { if (!maybeOwn(text, said.filter((s) => s.who === "desk").map((s) => s.text).join(" "))) { unsure = true; if (!maybe.includes(text)) maybe.push(text); } return notHeard(); } dropped = sorry = false;
    said.push({ who: "caller", text, ...(typed && { typed }) }); spoke = true; ill(text); const open = beyond.length + maybe.length > checked; const m = meaning(text, step, item.question), only = step && clear(text, item.question) === "yes"; if (!only && (saysMore(text, item.question) || (step && !m && !wantsAgain(text) && onlyAnswer(words(text).join(" "))))) beyond.push({ text, typed }); if (m === "again") return again();
    if (phase === "telling") { const on = () => { const first = asks(text) && !told; told ||= first; quiet(); void tellAll(first ? ASIDE.no_answers : null, Math.max(0, at)); }; return m || text.split(/\s+/).length <= 2 ? tell() : judge ? void reply(text, on) : asks(text) && !told ? on() : tell(); } // once in a call: its own echo could sound like a question // a yes before the question is an answer to nothing
    if (m === "amount") { quiet(); checked = beyond.length + maybe.length; return void say(ASIDE.amount); }
    if (m && m !== "no" && !counts) { quiet(); return void say(item.question || all.at(-1)); } // it came into another sentence, or before the question
    if (m && step && m !== "understood" && open) { quiet(); return void say(whatCounts()); }
    if (m) return void choose(m, typed ? "typed" : "voice"); const unclear = () => { quiet(); void say(asks(text) ? (step ? ASIDE.asked : ASIDE.asked_plain) : step ? ASIDE.unclear : ASIDE.unclear_plain); };
    if (judge && text.split(/\s+/).length > 2) return void reply(text, unclear); unclear();
  }
  function hangUp(why) {
    return closing ??= (async () => { still(); quiet(); judge?.drop(); over = why; if (phase !== "answered") phase = "ending"; const cut = partial; tell(); let last = null; try { last = await line.finish(); } catch { /* the line is gone anyway */ }
      const rest = clean(last?.text ?? cut ?? "").trim(); if (rest && !result && !waiting && !mostlyOwn(rest, all.join(" ")) && !maybeOwn(rest, own)) { said.push({ who: "caller", text: rest }); spoke = true; } // hung up in mid-sentence
      if (waiting) await waiting; if (!result) { const own = ownPart(said.filter((s) => s.who === "caller").map((s) => ({ text: s.text, typed: s.typed === true }))), r = await Promise.resolve(noAnswer(own && { words: own.words, typed: own.typed })).catch(() => null); if (own) kept = r?.kept === true ? (own.whole ? true : "partly") : false; } phase = "over"; tell(); })();
  }
  return {
    joined() { if (phase === "calling" && live()) void tellAll(); }, started() { if (live()) { callerTalks = true; ear.begins(); speech.begins(ownUntil === Infinity); tell(); } }, partial(t) { if (live()) { callerTalks = true; ear.begins(); speech.begins(ownUntil === Infinity); partial = Date.now() < ownUntil && maybeOwn(clean(t), own) ? "" : clean(t).trim(); tell(); } },
    early(t) { if (judge && live() && ["telling", "asking"].includes(phase) && !meaning(clean(t), step, item.question) && !(Date.now() < ownUntil && maybeOwn(clean(t), own)) && t.split(/\s+/).length > 2) judge.early(clean(t).trim()); }, final(t, typed = false) { if (!live() || phase === "calling") return false; heard(t, typed); return true; }, nothing() { callerTalks = false; speech.over(); ear.ends(); partial = ""; }, deaf() { callerTalks = false; error = "The desk can't hear you any more. Please press a button."; tell(); },
    choose, again, hangUp, yes: () => choose("yes", "button"), no: () => choose("no", "button"), owed: () => [], settled() {},
    view: () => ({ incoming: true, phase, sentences: all, question_from: from, at, aside, choices, step: step && { label: step.label }, report: item.report ?? null, place: item.place, since: item.since ?? null, partial, caller_talks: callerTalks, ...(judge && { thinking: Boolean(judge.open) }), result, error, unclear: spoke && !result, kept, unsure: closing ? maybe.join(" ").slice(0, 300) : "", ended: over, said: said.slice(-200), sent: [] }),
  };
}
