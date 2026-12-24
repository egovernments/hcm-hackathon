// One conversation: greeting, listening, reading back, yes or no, passing on. It decides nothing about the report itself.
// The line brings what was heard and plays what is said; `pass` hands words to the engine. Time and both of these come from outside, so tests need neither.
import { closest, named } from "./places.mjs";
import { answerIn, clear, correct, denied, echo, empty, maybeOwn, NO_WORDS, onlyHello, SAY, split, wantsAgain, wavers } from "./words.mjs";

const KEPT = 200; // sentences of a call its page can show
export const WAIT = { silence: 12_000, answer: 15_000, moment: 1500 };
/**
 * line: { say(text) -> Promise (played or hushed), hush(), finish() -> Promise<last thing heard or null>, prepare(text)?: this will probably be said next }
 * own: the places the caller calls from. If a report names none of them, the desk asks once: "Did you mean …?" or "Which place?". asked(what) tells the log, without words.
 * pass({ key, text, confirmed }) -> { ok, chain?, warning?, reason?, later? }   clean(text): takes out phone numbers and addresses
 */
export function makeTalk({ id, line, pass, places = [], own = [], asked: note = () => {}, clean = (t) => t, wait = WAIT, changed = () => {}, timers = { set: setTimeout, clear: clearTimeout } }) {
  let phase = "calling", partial = "", draft = "", before = [], misses = 0, asked = 0, typing = false, spoke = false, n = 0, ended = null, timer = null, turn = 0, ownVoice = "", ownUntil = 0, callerTalks = false, resume = null, ask = null, placed = false, last = null, vague = false;
  const said = [], sent = [], queue = []; // sent: { text, confirmed, parts: [{ key, text, state, chain, warning, reason }] }
  let working = Promise.resolve(), closing = null;

  const still = () => timers.clear(timer), tell = () => changed();
  const after = (ms, what) => { still(); timer = timers.set(what, ms); };
  const live = () => !closing;
  async function say(text, then, repeated = false) {
    const mine = ++turn; still(); resume = null; if (text !== SAY.moment && text !== SAY.thanks) { last = { text, then }; if (!repeated) said.push({ who: "desk", text }); } ownVoice = text; ownUntil = Infinity; tell();
    try { await line.say(text); } catch { /* the words are on the screen, too */ }
    if (mine !== turn) return;
    ownUntil = Date.now() + 1500; resume = then ?? null; goOn();
  }
  /** After a sentence of the desk, and once the caller is quiet: what comes next. */
  const goOn = () => { if (!live() || callerTalks || ownUntil === Infinity) return; const f = resume; resume = null; f?.(); };
  /** The same sentence once more, and then on as before. */
  function again() { if (!live() || !last || ["calling", "passing"].includes(phase)) return; quiet(); say(last.text, last.then, true); }
  const talking = () => ownUntil === Infinity;
  /** The desk stops talking at once, but still waits for what it was waiting for. */
  const quiet = () => { turn++; ownUntil = Math.min(ownUntil, Date.now() + 1500); line.hush(); };
  const listen = () => after(wait.silence, () => { if (++misses > 1) offerTyping(SAY.type); else say(SAY.silent, listen); });
  const waitForYes = () => after(wait.answer, () => { if (++asked > 1) { say(SAY.unconfirmed); deliver(take(), false); } else say(SAY.answer, waitForYes); });
  function offerTyping(words) { typing = true; say(words, () => after(wait.silence * 10, () => hangUp("silent"))); }
  const waitForMore = () => after(wait.silence, () => hangUp("done"));

  const take = () => { const all = [...before, draft].filter(Boolean).join("\n"); before = []; draft = ""; ask = null; placed = false; return all; };
  /** Asked, and still no place: it goes out under the caller's own place, as not confirmed. */
  const sure = () => { const v = vague; vague = false; return !v; };
  /** What the desk would answer to this report: a question about the place, or the reading back. */
  const answerTo = (text) => { if (placed || !own.length) return { say: SAY.heard(text) }; const c = closest(text, own); return c.known ? { say: SAY.heard(text) } : { ask: c.place ? c : {}, say: c.place ? SAY.meant(c.heard, c.place) : SAY.where }; };
  function readBack() {
    const a = answerTo(draft); if (!a.ask) return check();
    placed = true; ask = a.ask; phase = "placing"; asked = 0; note({ clear: Boolean(ask.place) }); say(a.say, waitForPlace);
  }
  const waitForPlace = () => after(wait.answer, () => { if (++asked > 1) { vague = true; check(); } else say(ask.place ? SAY.meant(ask.heard, ask.place) : SAY.where, waitForPlace); });
  /** Puts words where the unclear place stands in the report, or at its end. The report always holds what was heard; only the caller's word changes it. */
  function put(words) {
    const start = ask.heard ? draft.slice(0, ask.from) : `${draft.trim().replace(/[.!?…]+$/, "")}, in `, end = ask.heard ? draft.slice(ask.to) : ".";
    draft = start + words + end; ask = { ...ask, heard: words, from: start.length, to: start.length + words.length };
  }
  /** The caller has named the place, or said yes to it: only now it stands in the report, and all of it is read back. */
  function place(name) { quiet(); before = [...before, draft]; put(name); note({ settled: true }); check(); }
  function whichPlace() { quiet(); ask = { ...ask, place: null }; asked = 0; say(SAY.where, waitForPlace); }
  function placeAnswer(text) {
    const { answer, more } = answerIn(text), now = named(text, own), size = text.split(/\s+/).length, short = size <= 8;
    if (now.length === 1 && short && !denied(text, own)) return place(now[0]);
    if (now.length > 1 && short) { const right = /^(.+?)[\s,;.]+(?:and )?not /iu.exec(text), one = right && named(right[1], own); if (one?.length === 1) return place(one[0]); return whichPlace(); }
    if (!more || clear(text) === "yes") return (answer === "yes" || clear(text) === "yes") && ask.place ? place(ask.place) : answer === "no" && ask.place ? whichPlace() : (tell(), waitForPlace());
    if (denied(text, own)) return whichPlace();
    const c = short ? closest(text, own) : {};
    if (c.place && size - c.heard.split(/\s+/).length <= 2) { quiet(); put(c.heard.replace(/^the\s+/i, "")); ask.place = c.place; asked = 0; return say(SAY.meant(ask.heard, ask.place), waitForPlace); }
    draft = `${draft} ${more}`; quiet(); if (ask.place) return say(SAY.meant(ask.heard, ask.place), waitForPlace); vague = !named(draft, own).length; check(); // no place: it belongs to the report
  }
  function check() { ask = null; phase = "confirming"; asked = 0; say(SAY.heard(draft), waitForYes); }
  function heard(text) { misses = 0; typing = false; draft = draft ? `${draft} ${text}` : text; readBack(); }
  function missed() {
    if (phase === "placing") return waitForPlace();
    if (phase === "confirming") return waitForYes();
    if (phase === "passed") return waitForMore();
    if (++misses > 1) offerTyping(SAY.type); else say(SAY.again, listen);
  }
  /** A correction: the changed report is read back at once. Only a "no" lets a whole new sentence take the place of the report; without it the sentence is one more. */
  function change(more, no) {
    const next = correct(draft, more, places) ?? (no && more.split(/\s+/).length >= 4 && !/\bnot\b/i.test(more) ? more : null); if (!next) return false;
    quiet(); if (next !== draft) before.push(draft); draft = next; readBack(); return true;
  }
  function no() { if (phase === "placing" && live()) return ask.place ? whichPlace() : undefined; if (phase !== "confirming" || !live()) return; quiet(); before.push(draft); draft = ""; placed = false; phase = "listening"; say(SAY.retell, listen); }
  function yes() { if (phase === "placing" && live()) return ask.place ? place(ask.place) : undefined; if (phase !== "confirming" || !live() || !draft) return; quiet(); before = []; deliver(take(), true); }

  /** Hands the words over, one delivery after the other. Until the engine has said yes to a part it stays in `owed`. */
  function deliver(text, confirmed) {
    const certain = sure(), d = { text, confirmed, certain, parts: split(text).map((t) => ({ key: `call:${id}:${++n}`, text: t, state: "waiting" })) };
    sent.push(d); queue.push(d); still(); if (live()) phase = "passing"; tell();
    const thanked = confirmed && live() ? say(SAY.thanks) : null; // an answer at once; what became of it follows
    const slow = timers.set(() => { if (live() && phase === "passing" && !talking()) say(SAY.moment); }, wait.moment ?? 1500);
    return working = working.then(async () => {
      for (const p of d.parts) { const r = await pass({ key: p.key, text: p.text, confirmed: confirmed && certain }).catch(() => ({ ok: false, later: true, reason: "The campaign system can't be reached." })); settle(p, r); }
      timers.clear(slow); await thanked; if (!live() || phase !== "passing") return;
      const lost = d.parts.some((p) => p.state !== "passed");
      if (draft) return readBack(); // more was said meanwhile
      const refused = d.parts.find((p) => p.drop); phase = "passed"; say(refused ? refused.reason : lost ? SAY.notPassed : d.parts.some((p) => p.warning) ? SAY.passedNobody : SAY.passed, waitForMore);
    });
  }
  function settle(p, r) { Object.assign(p, r.ok ? { state: "passed", chain: r.chain, warning: r.warning, reason: undefined, later: undefined } : { state: "not_passed", reason: r.reason, later: r.later, drop: r.drop }); tell(); }

  function heardFinal(raw) {
    const text = clean(raw).trim(); partial = ""; callerTalks = false;
    if (Date.now() < ownUntil && echo(text, ownVoice)) { tell(); return goOn(); }
    if (!text) return missed();
    said.push({ who: "caller", text });
    if (!draft || phase !== "listening") if (wantsAgain(text) || (onlyHello(text) && phase !== "passed")) return again();
    if ((phase === "placing" || phase === "confirming") && wavers(text)) { tell(); return again(); }
    if (phase === "placing") return placeAnswer(text);
    if (phase === "confirming") {
      if (clear(text, draft) === "yes") return yes();
      const { answer, more } = answerIn(text);
      const fixed = more && answer !== "yes" && change(more, answer === "no"); if (fixed) return;
      if (answer === "no") { if (more) { before.push(draft); draft = more; } return no(); }
      const place = denied(text, places); if (place) return draft.includes(place) ? no() : (quiet(), readBack()); // the end of a correction, or a no
      if (more && own.length && more.split(/\s+/).length <= 3) { const c = closest(more, own); if (c.place && draft.includes(c.place)) { quiet(); return readBack(); } } // the place once more, not quite understood
      if (more) { draft = `${draft} ${more}`; quiet(); return readBack(); }
      return answer === "yes" ? yes() : (tell(), waitForYes());
    }
    if (empty(text)) { if (phase === "passed" && live()) return answerIn(text).answer === "no" || /bye|thank/i.test(text) ? hangUp("done") : waitForMore(); return phase === "passing" ? tell() : missed(); }
    if (phase === "passing") { draft = draft ? `${draft} ${text}` : text; return tell(); }
    quiet(); heard(text);
  }
  /** What the line heard last is taken in, then everything nobody confirmed goes out marked as such. */
  function hangUp(why) {
    if (closing) return closing;
    still(); quiet(); const was = phase; ended = why; phase = "ending";
    closing = (async () => {
      let last = null; try { last = await line.finish(); } catch { /* then the words recognised so far count */ }
      const text = clean(last?.text ?? partial).trim(); partial = "";
      if (last?.nothing) spoke = true;
      let confirmed = false;
      if (text && !(was === "calling")) {
        const { answer, more } = was === "confirming" && wavers(text) ? {} : was === "confirming" && clear(text, draft) === "yes" ? { answer: "yes" } : answerIn(text); said.push({ who: "caller", text });
        if (more) draft = draft ? `${draft} ${more}` : more; else if (was === "confirming" && answer === "yes" && draft) confirmed = true;
      }
      if (confirmed) before = [];
      const rest = take(); tell();
      if (rest) deliver(rest, confirmed); else if (spoke && !sent.length) deliver(NO_WORDS, false);
      await working; phase = "over"; tell();
    })();
    tell(); return closing;
  }
  return {
    joined() { if (phase !== "calling" || !live()) return; phase = "listening"; say(SAY.greeting, listen); },
    started() { if (!live()) return; still(); callerTalks = true; tell(); },
    partial(text) { if (!live()) return; still(); callerTalks = true; const t = clean(text).trim(); if (Date.now() < ownUntil && echo(t, ownVoice)) return; if (talking() && t && !maybeOwn(t, ownVoice)) quiet(); partial = t; tell(); },
    /** The caller has probably finished. What the desk would answer is made ready, but not said. */
    early(text) {
      const t = clean(text).trim(); if (!live() || !t || !line.prepare || (Date.now() < ownUntil && echo(t, ownVoice))) return;
      if (phase === "confirming") { const { answer, more } = answerIn(t); if (!more) return; line.prepare(SAY.heard((answer !== "yes" && correct(draft, more, places)) || `${draft} ${more}`)); }
      else if (phase === "listening" && !empty(t)) line.prepare(answerTo(draft ? `${draft} ${t}` : t).say);
    },
    /** false: nobody has answered yet, or the call is over; the words were not taken. */
    final(text) { if (!live() || phase === "calling") return false; heardFinal(text); return true; },
    /** Somebody spoke, but there were no words in it. */
    nothing() { if (!live() || phase === "calling") return; callerTalks = false; partial = ""; if (Date.now() < ownUntil) { tell(); return goOn(); } spoke = true; missed(); },
    /** The line can't hear any more; the screen still works. */
    deaf() { if (!live() || phase === "calling") return; callerTalks = false; typing = true; if (phase === "confirming") { tell(); waitForYes(); } else if (phase !== "passing") say(SAY.deaf, () => after(wait.silence * 10, () => hangUp("silent"))); else tell(); },
    yes, no, again, hangUp,
    /** Words that are not safely in the engine yet, as they would be sent now. This is what survives a restart. */
    owed() {
      const out = queue.flatMap((d) => d.parts.filter((p) => p.state !== "passed" && !p.drop).map((p) => ({ key: p.key, text: p.text, confirmed: d.confirmed && d.certain })));
      const open = [...before, draft, answerIn(partial).more].filter(Boolean).join("\n");
      if (open) split(open).forEach((text, i) => out.push({ key: `call:${id}:${n + 1 + i}`, text, confirmed: false }));
      else if (spoke && !sent.length && phase !== "over") out.push({ key: `call:${id}:1`, text: NO_WORDS, confirmed: false });
      return out;
    },
    settled(key, r) { const p = sent.flatMap((d) => d.parts).find((x) => x.key === key); if (p) settle(p, r); },
    view: () => ({ phase, partial, draft: phase === "confirming" ? draft : "", ask: phase === "placing" ? { heard: ask.place ? ask.heard : null, place: ask.place ?? null, places: ask.place || own.length > 6 ? [] : own } : null, typing, ended, caller_talks: callerTalks, said: said.slice(-KEPT), sent: sent.map(({ text, confirmed, parts }) => ({ text, confirmed, parts: parts.map(({ state, chain, warning, reason, later, drop }) => ({ state, chain, warning, reason, later, drop })) })) }),
  };
}
