// One conversation: greeting, listening, reading back, yes or no, passing on. It decides nothing about the report itself.
// The line brings what was heard and plays what is said; `pass` hands words to the engine. Time and both of these come from outside, so tests need neither.
import { yesEar } from "./ear.mjs";
import { isIll, maybeIll } from "./gate.mjs";
import { makeJudge } from "./judge.mjs";
import { DEPOT, makeOrder, placeFrom } from "./order.mjs";
import { closest, named } from "./places.mjs";
import { answerIn, asks, beyond, clear, correct, denied, empty, maybeOwn, NO_WORDS, onlyHello, ownSpeech, ownWords, repeats, SAY, split, takesBack, toDesk, wantsAgain, wavers } from "./words.mjs";

const KEPT = 200; // sentences of a call its page can show
export const WAIT = { silence: 12_000, answer: 15_000, moment: 1500 };
/**
 * line: { say(text) -> Promise (played or hushed), hush(), finish() -> Promise<last thing heard or null>, prepare(text)?: this will probably be said next }
 * own: the places the caller calls from. If a report names none of them, the desk asks once: "Did you mean …?" or "Which place?". asked(what) tells the log, without words.
 * sorter(): the model that sorts what the caller wants (lib/mind.mjs), or null: then every sentence is a report.
 * depot: contacting the warehouse as this person (lib/depot.mjs), or null where the engine doesn't allow it or doesn't know it. about: { place } if the call begins with that, otherwise null.
 * pass({ key, text, confirmed }) -> { ok, chain?, warning?, reason?, later? }   clean(text): takes out phone numbers and addresses
 */
export function makeTalk({ id, line, pass, sorter = null, depot = () => null, about = null, log = () => {}, places = [], own = [], asked: note = () => {}, clean = (t) => t, wait = WAIT, changed = () => {}, timers = { set: setTimeout, clear: clearTimeout } }) {
  let phase = "calling", partial = "", draft = "", before = [], misses = 0, asked = 0, typing = false, spoke = false, n = 0, ended = null, timer = null, turn = 0, ownVoice = "", ownUntil = 0, callerTalks = false, resume = null, late = "", wish = null, ask = null, placed = false, last = null, vague = false, dropped = false, sorry = false, cannot = "", warned = false, danger = false, cared = false; // cared: the gentler advice was given
  const ear = yesEar(() => { const o = order.open ? order.view() : null; return o ? (o.step === "yes" ? { key: `warehouse ${o.ref}`, text: o.question } : null) : phase === "confirming" && draft ? { key: draft, text: SAY.heard(draft) } : null; }); let counts = false;
  const speech = ownSpeech(), said = [], sent = [], queue = []; // sent: { text, confirmed, parts: [{ key, text, state, chain, warning, reason }] }
  let working = Promise.resolve(), closing = null, answered = false, moment = null;
  const judge = sorter && makeJudge({ turn: sorter, log, state: () => JSON.stringify([before, draft]), now: () => ({ kind: "out", draft: draft || null, turns: said.slice(-9).filter((s, i, all) => !(i === all.length - 1 && s.who === "caller")), brief: null, places: own, names: places, heard: said.filter((s) => s.who === "caller").map((s) => s.text) }) });

  const order = makeOrder({ id, depot: { check: (o) => depot().check(o), send: (o) => depot().send(o) }, places: () => depot()?.places ?? [], say: (text, then) => { quiet(); say(text, then); }, after: (ms, what) => after(ms, what), wait: wait.answer, changed: () => tell(), keep: (text) => keep(text), done: () => { if (!live()) return; phase = "passed"; asked = 0; misses = 0; answered = true; tell(); const words = late; late = ""; if (words) void sort(words, heard); else waitForNext(); } });
  const still = () => timers.clear(timer), tell = () => changed();
  const after = (ms, what) => { still(); timer = timers.set(what, ms); };
  const live = () => !closing;
  async function say(text, then, repeated = false) {
    if (danger && text !== SAY.moment && text !== SAY.thanks) { danger = false; if (!text.startsWith(SAY.danger)) text = `${SAY.danger} ${text}`; }
    const mine = ++turn; still(); resume = null; if (text !== SAY.moment && text !== SAY.thanks) { if (text !== SAY.sorry) last = { text, then }; if (!repeated) said.push({ who: "desk", text }); } speech.says(text, Date.now() < ownUntil); ownVoice = text; ownUntil = Infinity; const asks = ear.says(text), asking = () => { if (mine === turn) asks(); }; tell();
    try { await line.say(text, asking); } catch { /* the words are on the screen, too */ }
    if (mine !== turn) return; asking();
    ownUntil = Date.now() + 1500; resume = then ?? null; if (dropped && then && live() && !callerTalks) return notHeard(); goOn();
  }
  /** Words were taken for the desk's own voice. It may have been the caller after all, so it asks once; until it has heard somebody it doesn't ask again, or its own echo would keep it asking. */
  function notHeard() {
    if (talking()) { dropped = true; return; } dropped = false; if (!live() || phase === "passing" || order.sending) return goOn();
    const next = resume ?? (order.open ? order.question()[1] : phase === "confirming" ? waitForYes : phase === "placing" ? waitForPlace : phase === "passed" ? waitForMore : answered ? waitForNext : listen); resume = null;
    if (sorry) return next(); sorry = true; void say(SAY.sorry, next);
  }
  /** After a sentence of the desk, and once the caller is quiet: what comes next. */
  const goOn = () => { if (!live() || callerTalks || ownUntil === Infinity) return; const f = resume; resume = null; f?.(); };
  /** The same sentence once more, and then on as before. */
  function again() { if (!live() || !last || ["calling", "passing"].includes(phase)) return; quiet(); say(last.text, last.then, true); }
  const talking = () => ownUntil === Infinity;
  /** An answer the desk may have given itself ("yes" during "Please say yes or no") is none. */
  const maybeItself = (text) => (phase === "confirming" || order.open) && speech.lone(text, talking(), Date.now() < ownUntil);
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
  /** Said once, in front of what is read back: that the question in it isn't answered. */
  const first = () => { const c = cannot; cannot = ""; return c; };
  /** A doubtful report: the gentler advice, once per call, in front of what is read back or asked, so that nobody misses it by hanging up, and the question stays the last thing said. */
  const gently = () => { if (cared || warned || !maybeIll(draft, [...own, ...places])) return ""; cared = true; return `${SAY.care} `; };
  function readBack(lead = "") {
    const a = answerTo(draft); if (!a.ask) return check(lead);
    placed = true; ask = a.ask; phase = "placing"; asked = 0; note({ clear: Boolean(ask.place) }); say(first() + gently() + lead + a.say, waitForPlace);
  }
  const waitForPlace = () => after(wait.answer, () => { if (++asked > 1) { vague = true; check(); } else say(ask.place ? SAY.meant(ask.heard, ask.place) : SAY.where, waitForPlace); });
  /** Puts words where the unclear place stands in the report, or at its end. The report always holds what was heard; only the caller's word changes it. */
  function put(words) {
    const start = ask.heard ? draft.slice(0, ask.from) : `${draft.trim().replace(/[.!?…]+$/, "")}, in `, end = ask.heard ? draft.slice(ask.to) : ".";
    draft = start + words + end; ask = { ...ask, heard: words, from: start.length, to: start.length + words.length };
  }
  /** The caller has named the place, or said yes to it: only now it stands in the report, and all of it is read back. */
  function place(name) { quiet(); before = [...before, draft]; put(name); absorb(); note({ settled: true }); check(); }
  function whichPlace() { quiet(); ask = { ...ask, place: null }; asked = 0; say(SAY.where, waitForPlace); }
  function placeAnswer(text) {
    const { answer, more } = answerIn(text), now = named(text, own), size = text.split(/\s+/).length, short = size <= 8;
    if (now.length === 1 && short && !denied(text, own)) return place(now[0]);
    if (now.length > 1 && short) { const right = /^(.+?)[\s,;.]+(?:and )?not /iu.exec(text), one = right && named(right[1], own); if (one?.length === 1) return place(one[0]); return whichPlace(); }
    if (!more || clear(text) === "yes") return (answer === "yes" || clear(text) === "yes") && ask.place ? place(ask.place) : answer === "no" && ask.place ? whichPlace() : (tell(), waitForPlace());
    if (denied(text, own)) return whichPlace();
    const c = short ? closest(text, own) : {};
    if (c.place && size - c.heard.split(/\s+/).length <= 2) { quiet(); put(c.heard.replace(/^the\s+/i, "")); ask.place = c.place; asked = 0; return say(SAY.meant(ask.heard, ask.place), waitForPlace); }
    return sort(more, (t) => { draft = `${draft} ${t}`; quiet(); if (ask.place) return say(first() + SAY.meant(ask.heard, ask.place), waitForPlace); vague = !named(draft, own).length; check(); }); // no place: it belongs to the report
  }
  const keep = (text) => { late = late ? `${late} ${text}` : text; };
  /** No answer to the warehouse question. Whatever may be news is kept, however short, and read back when the question is settled; until then the desk says that it isn't passed on. */
  function aside(text) {
    const [again, next] = order.question(), news = !toDesk(text) && !wavers(text) && beyond(text, places); if (news) keep(text);
    say([news && DEPOT.kept, again].filter(Boolean).join(" "), next);
  }
  /** A yes that came before the report was read out to its end, or into another sentence: the report is read out, and then asked about. While something added is still being sorted, that comes first. */
  const readAgain = () => (judge?.open ? tell() : say(SAY.heard(draft), waitForYes));
  function check(lead = "") { ask = null; phase = "confirming"; asked = 0; say(first() + gently() + lead + SAY.heard(draft), waitForYes); }
  function heard(text, lead) { misses = 0; typing = false; draft = draft ? `${draft} ${text}` : text; readBack(lead); }
  const waitForNext = () => after(wait.silence, () => { if (++misses > 1) hangUp("done"); else say(SAY.more, waitForNext); });
  /** The open question once more, after the desk has answered something else. */
  const openQuestion = () => (order.open ? order.question() : phase === "confirming" ? [SAY.heard(draft), waitForYes] : phase === "placing" ? [ask.place ? SAY.meant(ask.heard, ask.place) : SAY.where, waitForPlace] : ["", waitForNext]);
  /** Without the model's answer. A question to the desk isn't answered, and the desk says so; a question that may be news is read back as well. */
  function plainly(text, rules) {
    const kind = toDesk(text); if (!kind) { if (asks(text)) cannot = `${SAY.noAnswers} `; return rules(text); }
    quiet(); answered = true; misses = 0; const [again, next] = openQuestion(); asked = 0; if (phase === "passed") phase = "listening";
    say([kind === "tell" ? !again && SAY.tell : SAY.noAnswers, again].filter(Boolean).join(" "), next);
  }
  /** Words that may be a report, a question, both, or a goodbye. `rules`: what happens to them without the model. */
  async function sort(text, rules) {
    if (!judge) return plainly(text, rules);
    quiet(); still(); const slow = timers.set(() => { if (live() && judge.open && !callerTalks) moment = say(SAY.moment); }, wait.moment ?? 1500), done = judge.ask(text); tell();
    const got = await done; timers.clear(slow); if (!got || !live()) return; await moment; moment = null; if (!live()) return;
    const { report, say: reply, end, urgent, warehouse } = got.result ?? {}; if (!got.result) return plainly(got.text, rules);
    if (warehouse && !urgent) {
      if (!depot() && !report && !draft) return rules(got.text); // who may not ask the warehouse says it as a report, and the officer decides
      if (depot() && !report && !draft) { phase = "passed"; answered = true; return void order.begin(warehouse); }
      if (depot()) wish = warehouse; // the report comes first
    }
    if (report) order.drop();
    if (report) { // with a draft on the table it is the whole new report, in the caller's own words
      const lead = urgent ? `${SAY.danger} ` : reply ? `${reply} ` : ""; if (phase === "passed") phase = "listening"; misses = 0; typing = false; draft = report; return readBack(lead); }
    answered = true; misses = 0; typing = false; if (end) return void say(reply || SAY.bye).then(() => { if (live() && !callerTalks) hangUp("done"); });
    const [again, next] = openQuestion(); asked = 0; if (phase === "passed") phase = "listening"; say([reply, again].filter(Boolean).join(" "), next);
  }
  /** The report is about to be changed or taken back while the model still sorts something added: that goes in first, in the caller's own words. Only if all of it is questions does it stay open, and is asked about again with the new report: "When we arrived the box was open" looks like one, too. */
  function absorb() { const words = judge?.open ?? ""; if (words.split(/(?<=[.!?])\s+/).every((s) => !s || asks(s))) return; judge.drop(); draft = draft ? `${draft} ${words}` : words; }
  function missed() {
    if (order.open) return order.question()[1]();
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
  function no() { if (order.open && live()) return order.no(); if (phase === "placing" && live()) return ask.place ? whichPlace() : undefined; if (phase !== "confirming" || !live()) return; quiet(); absorb(); before.push(draft); draft = ""; placed = false; phase = "listening"; say(SAY.retell, listen); }
  /** ref: which question of the warehouse part a button answers. -> false if that question is no longer the open one. */
  function yes(ref = null) { if (ref !== null || (order.open && live())) return live() && order.yes("button", ref); if (phase === "placing" && live()) return ask.place ? place(ask.place) : undefined; if (phase !== "confirming" || !live() || !draft) return; if (judge?.open) return tell(); quiet(); before = []; /* something was added and isn't read back yet: that comes first, and then the question */ deliver(take(), true); }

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
      if (draft) { if (!judge) return readBack(); const more = draft; draft = ""; phase = "passed"; return void sort(more, heard); } // more was said meanwhile
      const refused = d.parts.find((p) => p.drop); phase = "passed"; const w = wish && !lost ? placeFrom(wish, d.text, depot()?.places ?? [], own) : null; if (!lost) wish = null; if (w) return void order.begin(w); say(refused ? refused.reason : lost ? SAY.notPassed : d.parts.some((p) => p.warning) ? SAY.passedNobody : SAY.passed, waitForMore);
    });
  }
  function settle(p, r) { Object.assign(p, r.ok ? { state: "passed", chain: r.chain, warning: r.warning, reason: undefined, later: undefined } : { state: "not_passed", reason: r.reason, later: r.later, drop: r.drop }); tell(); }

  function heardFinal(raw, typed = false) {
    const text = clean(raw).trim(), itself = !typed && ((Date.now() < ownUntil && ownWords(text, ownVoice)) || maybeItself(text)); partial = ""; callerTalks = false; speech.over(); counts = ear.ends();
    if (itself) { tell(); return notHeard(); }
    if (!text) return missed(); dropped = sorry = false;
    said.push({ who: "caller", text }); if (!warned && isIll(text, [...own, ...places])) warned = danger = true; // whatever the desk says next, it begins with the advice to get help
    if (!draft || phase !== "listening") if (wantsAgain(text) || (onlyHello(text) && phase !== "passed")) return again();
    if (order.sending) { keep(text); return tell(); }
    if (order.open && isIll(text, [...own, ...places])) { const words = [late, text].filter(Boolean).join(" "); late = ""; order.drop(); quiet(); phase = "listening"; return sort(words, heard); } // it doesn't wait for the warehouse question
    if (order.open) return order.answer(text, counts) ? undefined : sort(text, () => aside(text));
    if (phase === "confirming" && !takesBack(text) && repeats(text)) { tell(); return asked++ && !typed ? waitForYes() : say(SAY.answer, waitForYes); } // spoken: asked once more, or its own echo would keep it asking; typed: every time
    if ((phase === "placing" || phase === "confirming") && wavers(text)) { tell(); return judge && text.split(/\s+/).length > 2 ? sort(text, () => again()) : again(); }
    if (phase === "placing") return placeAnswer(text);
    if (phase === "confirming") {
      if (takesBack(text)) return no();
      if (clear(text, draft, { report: true }) === "yes") return counts ? yes() : readAgain();
      const { answer, more } = answerIn(text); if (judge?.open && answer === "yes" && !more) return tell(); if (answer === "no" || denied(text, places) || (more && correct([draft, judge?.open].filter(Boolean).join(" "), more, places))) absorb();
      const fixed = more && answer !== "yes" && change(more, answer === "no"); if (fixed) return;
      if (answer === "no") { if (more) { before.push(draft); draft = more; } return no(); }
      const place = denied(text, places); if (place) return draft.includes(place) ? no() : (quiet(), readBack()); // the end of a correction, or a no
      if (more && own.length && more.split(/\s+/).length <= 3) { const c = closest(more, own); if (c.place && draft.includes(c.place)) { quiet(); return readBack(); } } // the place once more, not quite understood
      if (more) { const add = (t) => { draft = `${draft} ${t}`; quiet(); readBack(); }; return answer === "yes" ? add(more) : sort(more, add); }
      return answer === "yes" ? (counts ? yes() : readAgain()) : (tell(), waitForYes());
    }
    if (empty(text)) { if ((phase === "passed" || answered) && live()) return answerIn(text).answer === "no" || /bye|thank/i.test(text) ? hangUp("done") : phase === "passed" ? waitForMore() : waitForNext(); return phase === "passing" ? tell() : missed(); }
    if (phase === "passing") { draft = draft ? `${draft} ${text}` : text; return tell(); }
    quiet(); return sort(text, heard);
  }
  /** What the line heard last is taken in, then everything nobody confirmed goes out marked as such. */
  function hangUp(why) {
    if (closing) return closing;
    still(); const may = ear.counts; const speaking = talking(), just = Date.now() < ownUntil, itself = (t) => speech.lone(t, speaking, just); quiet(); const was = phase, unsorted = [judge?.open, late].filter(Boolean).join(" "); late = ""; ended = why; phase = "ending";
    closing = (async () => {
      let last = null; try { last = await line.finish(); } catch { /* then the words recognised so far count */ }
      const text = clean(last?.text ?? partial).trim(); partial = "";
      if (last?.nothing) spoke = true;
      let confirmed = false;
      if ((text || unsorted) && was !== "calling") {
        const doubts = (was === "confirming" || order.open) && (wavers(text) || itself(text) || (was === "confirming" && repeats(text))), agreed = clear(text, order.open ? order.view().question ?? "" : draft, { report: !order.open }) === "yes" && (order.open || was === "confirming");
        const { answer, more = "" } = doubts ? {} : agreed ? { answer: "yes" } : answerIn(text); if (text) said.push({ who: "caller", text });
        // Not sorted yet: the model may still say that it was only a question. Without its answer the words count as a report.
        let words = judge ? more : [unsorted, more].filter(Boolean).join(" "), whole = false; if (judge && (unsorted || more)) { const got = await judge.settle(more); words = got ? got.result ? got.result.report ?? "" : got.text : [unsorted, more].filter(Boolean).join(" "); whole = Boolean(got?.result); if (whole && !words) answered = true; }
        if (words && !whole && toDesk(words)) { words = ""; answered = true; }
        if (words) draft = draft && !whole ? `${draft} ${words}` : words; else if (!more && !unsorted && was === "confirming" && answer === "yes" && draft) confirmed = may;
      }
      if (order.open && may && !itself(text) && clear(text, order.view()?.question ?? "") === "yes") void order.yes("voice"); // said just before hanging up
      await order.busy; if (confirmed) before = [];
      const rest = take(); tell();
      if (rest) deliver(rest, confirmed); else if (spoke && !sent.length && !answered) deliver(NO_WORDS, false);
      await working; phase = "over"; tell();
    })();
    tell(); return closing;
  }
  return {
    joined() { if (phase !== "calling" || !live()) return; phase = "listening"; if (about && depot()) { phase = "passed"; return void order.begin(about); } say(judge ? SAY.open : SAY.greeting, listen); },
    started() { if (!live()) return; still(); callerTalks = true; ear.begins(); speech.begins(talking()); tell(); },
    partial(text) { if (!live()) return; still(); callerTalks = true; ear.begins(); speech.begins(talking()); const t = clean(text).trim(); if (Date.now() < ownUntil && ownWords(t, ownVoice)) return; if (talking() && t && !maybeOwn(t, ownVoice)) quiet(); partial = t; tell(); },
    /** The caller has probably finished. What the desk would answer is made ready, but not said. */
    early(text) {
      const t = clean(text).trim(); if (!live() || !t || !line.prepare || (Date.now() < ownUntil && ownWords(t, ownVoice))) return;
      if (phase === "confirming") { const { answer, more } = answerIn(t); if (!more) return; line.prepare(SAY.heard((answer !== "yes" && correct(draft, more, places)) || `${draft} ${more}`)); }
      else if (judge) { if (["listening", "passed"].includes(phase) && !empty(t)) judge.early(t); }
      else if (phase === "listening" && !empty(t)) line.prepare(answerTo(draft ? `${draft} ${t}` : t).say);
    },
    /** false: nobody has answered yet, or the call is over; the words were not taken. */
    final(text, typed = false) { if (!live() || phase === "calling") return false; heardFinal(text, typed); return true; },
    /** Somebody spoke, but there were no words in it. */
    nothing() { if (!live() || phase === "calling") return; callerTalks = false; speech.over(); ear.ends(); partial = ""; if (Date.now() < ownUntil) { tell(); return goOn(); } spoke = true; missed(); },
    /** The line can't hear any more; the screen still works. */
    deaf() { if (!live() || phase === "calling") return; callerTalks = false; typing = true; if (phase === "confirming") { tell(); waitForYes(); } else if (phase !== "passing") say(SAY.deaf, () => after(wait.silence * 10, () => hangUp("silent"))); else tell(); },
    yes, no, again, hangUp,
    /** The button "Contact the warehouse", or a place chosen for it. Words that are still open come first: they are read back, and the button can be pressed after that. */
    warehouse(place) { if (!live() || phase === "calling" || !depot()) return false; if (order.open) { void order.choose(place); return true; } if (draft || judge?.open || phase === "passing") return false; quiet(); phase = "passed"; void order.begin({ place }); return true; },
    /** Words that are not safely in the engine yet, as they would be sent now. This is what survives a restart. */
    owed() {
      const out = queue.flatMap((d) => d.parts.filter((p) => p.state !== "passed" && !p.drop).map((p) => ({ key: p.key, text: p.text, confirmed: d.confirmed && d.certain })));
      const open = [...before, draft, judge?.open, late, answerIn(partial).more].filter(Boolean).join("\n");
      if (open) split(open).forEach((text, i) => out.push({ key: `call:${id}:${n + 1 + i}`, text, confirmed: false }));
      else if (spoke && !sent.length && phase !== "over") out.push({ key: `call:${id}:1`, text: NO_WORDS, confirmed: false });
      return out;
    },
    settled(key, r) { const p = sent.flatMap((d) => d.parts).find((x) => x.key === key); if (p) settle(p, r); },
    view: () => ({ phase, warehouse: order.view(), may_ask: Boolean(depot()), partial, draft: phase === "confirming" ? draft : "", ask: phase === "placing" ? { heard: ask.place ? ask.heard : null, place: ask.place ?? null, places: ask.place || own.length > 6 ? [] : own } : null, typing, ended, caller_talks: callerTalks, ...(judge && { thinking: Boolean(judge.open) }), said: said.slice(-KEPT), sent: sent.map(({ text, confirmed, parts }) => ({ text, confirmed, parts: parts.map(({ state, chain, warning, reason, later, drop }) => ({ state, chain, warning, reason, later, drop })) })) }),
  };
}
