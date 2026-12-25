// The calls that are going on: who calls, over which line, what the page sees, and that nothing said is lost when a page, a line or this program goes away.
import { AWAY } from "./door.mjs";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { makeBrief } from "./brief.mjs";
import { pathOf } from "./places.mjs";
import { makeTalk } from "./talk.mjs";

const LOST = 20_000, NOT_ANSWERED = 45_000, KEEP = 10 * 60_000, TYPING = 20;
export class CallError extends Error { constructor(status, code, text) { super(text); Object.assign(this, { status, code }); } }
const REFUSED = {
  busy: [429, "busy", "All lines are busy: four other calls are going on. Try again in a few minutes, or type your message."],
  day: [429, "day", "Today's call minutes are used up. You can type your message instead."],
  record: [503, "record", "Calls can't be counted right now, so none can start. You can type your message instead."],
};
/** Where an error came from: file and line, never its message, because a caller's words could stand in it. */
export const origin = (e) => /([\w.-]+\.m?js:\d+)/.exec(String(e?.stack ?? "").split("\n").slice(1).join("\n"))?.[1] ?? null;
const SIGN_IN = 12 * 60_000; // a sign-in is renewed within 10 minutes; if the engine still refuses it then, only signing in again helps
export function makeCalls({ passed = () => {}, learn = null, door, unsent, limits, still = async () => "yes", voice, typed, clean, log, wait, mind = null, minded = () => true, depot = null, lostAfter = LOST, retryEvery = 10_000, giveUp = 10_000 }) {
  const inside = new AsyncLocalStorage(); // everything that goes on in a call knows which call it is, also what nobody waits for
  const calls = new Map(); // hold -> call. `hold` is what the caller's page has in its hand; it is never logged.
  const short = (id) => id.slice(0, 8);

  /** place: null when the caller says it instead of choosing it. incoming: the desk calls this person; then it always begins, by reading if need be. */
  async function begin({ person, cookie, place, places = [], typing, incoming = null, about = null }) {
    if (incoming && !typing) try { return await begin2({ person, cookie, place, typing, incoming }); } catch (e) { log("incoming_by_reading", { code: e.code }); typing = true; }
    return begin2({ person, cookie, place, places, typing, incoming, about });
  }
  async function begin2({ person, cookie, place, places = [], typing, incoming, about }) {
    const may = !incoming && depot ? depot.of(cookie).catch(() => null) : null; if (about && !await may) throw new CallError(403, "warehouse", "Your sign-in can't ask the warehouse from here.");
    const id = randomBytes(8).toString("hex"), hold = randomBytes(16).toString("hex"), line = typing ? typed : voice;
    if (typing && [...calls.values()].filter((c) => c.typing && !c.over).length >= TYPING) throw new CallError(...REFUSED.busy);
    if (!typing && line.ready === false) throw new CallError(503, "line", "The voice line isn't ready. You can type your message instead.");
    const given = typing ? { seconds: 600 } : limits.start(id); if (given.refused) throw new CallError(...REFUSED[given.refused]);
    const early = []; let talk = null; const to = (name) => (...a) => inside.run(c, () => { try { return talk ? talk[name](...a) : early.push([name, a]); } catch (e) { fault(c, e); } });
    const c = { id, hold, person, cookie, place, places, typing, incoming, over: false, streams: new Set(), from: Date.now(), mode: undefined, clocks: [] };
    return inside.run(c, async () => {
    let open; const parts = [...new Set([place, ...places].filter(Boolean).flatMap((p) => p.split("/")))];
    try { open = await line.open({ id, terms: incoming ? [] : parts.slice(0, 40), on: { joined: to("joined"), started: to("started"), partial: to("partial"), early: to("early"), final: to("final"), nothing: to("nothing"), deaf: to("deaf"), lost: () => void end(c, "lost") } }); }
    catch (e) { log("call_not_opened", { id: short(id), code: e.code ?? "error" }); throw new CallError(503, "line", "The voice line can't be reached. You can type your message instead."); }
    const sorter = mind && minded() ? (o) => mind(c, o) : null;
    void may?.then((d) => { c.depot = d; if (d) changed(c); }); if (about) c.depot = await may;
    void learn?.(c); c.attach = open.attach; c.line = open; talk = c.talk = incoming ? makeBrief({ line: open, item: incoming, clean, sorter, log: (what, more) => log(what, { id: short(id), ...more }), answer: (which, by, own) => answered(c, which, by, own), ended: async (own) => { const r = await door.act(cookie, incoming.id, { do: "ended", ...own }); c.unknown = c.hanging === true && r.status !== 200; return { kept: r.status === 200 && r.json?.kept === true }; }, changed: () => changed(c), note: (what, more) => log(what, { id: short(id), ...more }), ...(wait?.brief && { wait: wait.brief }) }) : makeTalk({ id, line: open, sorter, about, depot: () => c.depot ?? null, log: (what, more) => log(what, { id: short(id), ...more }), own: place ? place.split("/") : parts, places: parts, asked: (what) => log("place_asked", { id: short(id), ...what }), clean, wait, changed: () => changed(c), pass: (part) => pass(c, part) });
    c.kind = open.browser.kind; calls.set(hold, c); for (const [name, a] of early) talk[name](...a);
    c.clocks.push(setTimeout(() => void end(c, "time"), given.seconds * 1000), setTimeout(() => { if (talk.view().phase === "calling") void end(c, "no_line"); }, NOT_ANSWERED)); left(c);
    log("call_started", { id: short(id), line: c.kind, typing, role: person.role, ...(incoming && { incoming: true }) });
    void door.mode().then((m) => { c.mode = m; changed(c); });
    return { call: hold, line: { ...open.browser, ...(open.attach && { path: `/api/calls/${hold}/sound` }) }, seconds: given.seconds };
    }).catch((e) => { // it never began: nothing of it stays behind
      c.failed = true; if (calls.has(hold)) fault(c, e); else { if (!typing) limits.end(id); void Promise.resolve().then(() => c.line?.finish()).catch(() => {}); } throw e;
    });
  }
  /** The engine takes a report only for a place. Said, but none of this person's places: never guessed. */
  const NOWHERE = { ok: false, code: "no_place", drop: true, later: false, reason: "I couldn't tell which place this is about. Please call again and name the place." };
  const send = (cookie, place, places, part) => { const to = place ?? pathOf(part.text, places ?? []); return to ? door.capture(cookie, to, part) : NOWHERE; };
  /** The answer to a call from the desk, through the same door as the button in Campaign live. by: "typed" only for an engine that names it in answered_by; an older one would refuse the answer. own: what the officer said beside it. The answer never fails because of those words. */
  async function answered(c, which, by, own = null) {
    const { id, step } = c.incoming, body = { do: "answered", answer: which, by: by === "typed" && !c.incoming.answered_by?.includes("typed") ? "voice" : by, ...(which !== "understood" && { contents_hash: step.contents_hash }) };
    const act = async (b) => { const r = await door.act(c.cookie, id, b); if (r.status === 0 || r.status >= 500) c.hanging = true; return r; }; // it may have arrived although no reply came back
    let r = await act({ ...body, ...own }); if (r.status === 400 && body.by === "typed") { body.by = "voice"; r = await act({ ...body, ...own }); } // the engine went back to an older version during this call
    if (own && ([400, 429].includes(r.status) || (r.status === 409 && r.json?.error?.code === "key"))) r = await act(body);
    if (r.status === 200) c.hanging = false; if (r.status === 200) return { ok: true, say: r.json?.say ?? null, kept: r.json?.kept === true }; const later = r.status === 0 || r.status === 401 || r.status === 429 || r.status >= 500;
    return { ok: false, later, reason: later ? "Your answer didn't get through. Please press again." : r.json?.error?.text ?? "This call is over." };
  }
  async function pass(c, part) {
    const from = Date.now(), r = await send(c.cookie, c.place, c.places, part);
    log("passed_on", { id: short(c.id), ok: r.ok, status: r.status ?? 202, chars: part.text.length, confirmed: part.confirmed, ms: Date.now() - from });
    if (r.ok) passed(c.person.id, r.chain);
    void door.mode().then((m) => { c.mode = m; changed(c); }); return r; // the caller waits for the answer, not for this
  }
  function changed(c) {
    if (!c.talk) return; const seen = c.broken ? c.seen : c.seen = c.talk.view(); if (seen.phase === "over" && !c.ending) void end(c, seen.ended); // the desk hung up by itself: the line is free at once
    c.stored = unsent.set(c.id, { who: c.person.id, place: c.place, places: c.place ? undefined : c.places, items: owed(c) });
    if (c.told) return; c.told = true; queueMicrotask(() => { c.told = false; const data = `data: ${JSON.stringify(view(c))}\n\n`; for (const s of c.streams) s.write(data); });
  }
  const owed = (c) => { if (c.broken) try { return c.talk.owed(); } catch { return c.stored?.items ?? []; } return c.talk.owed(); };
  const view = (c) => ({ ...(c.broken ? { ...c.seen, phase: c.over ? "over" : "ending" } : c.talk.view()), ...(c.fault && { ended: "fault" }), ...(c.incoming && { unknown: open(c) }), place: c.place ?? c.incoming?.place ?? c.person.place, line: c.kind, mode: c.mode, seconds: Math.floor((Date.now() - c.from) / 1000) });
  /** Was an answer given of which nobody knows whether the engine has it? Then the page must not say that there was none. */
  const open = (c) => c.unknown ?? (c.broken && !c.seen?.result ? true : c.hanging === true);
  /** An error nobody caught, in one call: only this call ends, and its page says so. What was said stays kept as after any other end. */
  function fault(c, e) {
    log("call_fault", { id: short(c.id), name: e?.name, where: origin(e) }); if (c.fault) return; c.fault = true;
    void end(c, "fault"); c.clocks.push(setTimeout(() => c.enough?.(), giveUp));
  }
  /** Hanging up itself fails, or never comes to an end: the line is closed and the engine is told. Whether an answer was on its way is then open, unless the engine says that there was none. */
  async function force(c) {
    c.broken = true; void Promise.resolve().then(() => c.line?.finish()).catch(() => {}); if (!c.incoming || c.seen?.result) return;
    const r = await door.act(c.cookie, c.incoming.id, { do: "ended" }); c.unknown = r.status !== 200;
  }
  function end(c, why) {
    return c.ending ??= inside.run(c, async () => {
      while (!c.talk && !c.failed) await new Promise((r) => setTimeout(r, 20));
      for (const t of c.clocks) clearTimeout(t); if (!c.talk) { c.over = true; return; } clearTimeout(c.away);
      if (!c.typing) limits.end(c.id); const enough = new Promise((_, no) => { c.enough = () => no(new Error("The call didn't end.")); });
      try { await Promise.race([c.talk.hangUp(why), enough]); } catch (e) { if (!c.fault) { log("call_fault", { id: short(c.id), name: e?.name, where: origin(e) }); c.fault = true; } await force(c); } for (const t of c.clocks) clearTimeout(t); c.over = true; c.overAt = Date.now(); changed(c);
      const v = view(c); log("call_ended", { id: short(c.id), why, seconds: Math.round((c.overAt - c.from) / 1000), parts: v.sent.flatMap((s) => s.parts).length, not_passed: owed(c).length });
    });
  }
  /** Nobody looks at this call any more: after a while that is a lost line. */
  function left(c) { clearTimeout(c.away); if (!c.streams.size && !c.over) c.away = setTimeout(() => void end(c, "lost"), lostAfter); }
  /** The person signed out, perhaps in another tool, and somebody else may sit at this browser now: nothing more is shown or taken. The words stay kept for the person who said them. */
  function signedOut(c) {
    if (c.out) return; c.out = true; log("signed_out", { id: short(c.id) });
    for (const s of c.streams) { s.write(`data: ${JSON.stringify({ phase: "signed_out" })}\n\n`); s.end(); } c.streams.clear();
    void end(c, "signed_out").then(() => { c.helpless = true; });
  }
  async function signedIn(c) {
    const s = await still(c.cookie); if (s === "yes" && !c.out) return;
    if (s === "unknown") throw new CallError(503, "sign_in_away", AWAY); signedOut(c); throw new CallError(401, "sign_in", "Your sign-in has ended. Sign in again.");
  }
  // A line that stays open is asked about, too. The sign-in's answer counts for 3 seconds, so this costs one question to Keycloak in that time.
  const watch = setInterval(() => { for (const c of calls.values()) if (!c.out && !c.watched && (c.streams.size || !c.over)) { c.watched = true; void still(c.cookie).then((s) => { if (s === "no") signedOut(c); }).finally(() => { c.watched = false; }); } }, 500); watch.unref();
  /** A call belongs to the browser that began it: its secret name alone, from a log for example, opens nothing. */
  const get = (hold, cookie) => { const c = calls.get(hold); if (!c || c.cookie !== cookie) throw new CallError(404, "no_call", "This call is over."); return c; };

  // What the engine didn't take is tried again with the same key, as long as this program runs and trying can help.
  let trying = false;
  const again = setInterval(async () => {
    if (trying) return; trying = true;
    try {
      for (const c of calls.values()) {
        if (!c.over || c.broken) { if (c.broken && !c.streams.size && Date.now() - c.overAt > KEEP) calls.delete(c.hold); continue; } // after a fault in hanging up, the person passes on by hand what is still kept
        if (c.helpless !== true) for (const part of c.talk.owed()) { const r = await send(c.cookie, c.place, c.places, part); if (!r.ok && (!r.later || (r.status === 401 && Date.now() - c.overAt > SIGN_IN))) c.helpless = true; if (r.ok) log("passed_on_later", { id: short(c.id), chars: part.text.length }); c.talk.settled(part.key, r); if (r.ok) { c.mode = await door.mode(); changed(c); } else break; }
        if (!c.streams.size && Date.now() - c.overAt > KEEP && (c.helpless || !c.talk.owed().length)) calls.delete(c.hold);
      }
    } finally { trying = false; }
  }, retryEvery); again.unref();

  /** Words of this person from calls that nobody here is still trying to pass on: after a restart, or after a sign-in ran out. */
  const waiting = (who) => { const busy = new Set([...calls.values()].filter((c) => !c.helpless && !(c.broken && c.over)).map((c) => c.id)); return unsent.of(who).filter((x) => !busy.has(x.id)); };
  return {
    begin,
    /** Is anybody in a call here, typed ones included? A release waits for its end. */
    any: () => [...calls.values()].some((c) => !c.over),
    /** Is this person in a call right now? */
    inCall: (who) => [...calls.values()].some((c) => c.person.id === who && !c.over && !c.ending),
    /** The caller's sound, from the page that holds this call. */
    attach(hold, cookie, socket) { const c = calls.get(hold); if (!c?.attach || c.ending || cookie !== c.cookie) return false; inside.run(c, () => c.attach(socket)); return true; },
    /** An error nobody caught. true: it belonged to a call, and only that one ends. */
    fault(e) { const c = inside.getStore(); if (!c) return false; fault(c, e); return true; },
    async act(hold, cookie, what, text) {
      const c = get(hold, cookie); if (what === "hang_up") return void end(c, "caller"); await signedIn(c);
      if (c.over || c.ending) throw new CallError(409, "over", "This call is already over.");
      inside.run(c, () => {
      if (what === "yes") { if (c.talk.yes(typeof text === "string" ? text : null) === false) throw new CallError(409, "other_question", "The question has changed. Please read it again."); } else if (what === "no") c.talk.no(); else if (what === "again") c.talk.again(); else if (what === "warehouse") { if (!c.talk.warehouse?.(typeof text === "string" ? text : null)) throw new CallError(409, "not_yet", "Please finish what you are reporting first."); } else if (what === "understood") c.talk.choose?.("understood", "button");
      else { if (typeof text !== "string" || !text.trim()) throw new CallError(400, "form", "There is no text yet."); if (text.length > 8000) throw new CallError(413, "too_long", "That is too long. Please send it in two messages."); if (!c.talk.final(text, true)) throw new CallError(409, "not_yet", "The desk hasn't answered yet. Please send it again in a moment."); }
      });
    },
    async follow(hold, cookie, res) { const c = get(hold, cookie); await signedIn(c); if (res.gone) return; c.streams.add(res); clearTimeout(c.away); res.write(`data: ${JSON.stringify(view(c))}\n\n`); const beat = setInterval(() => res.write(": \n\n"), 15_000); res.on("close", () => { clearInterval(beat); c.streams.delete(res); left(c); }); },
    waiting: (who) => waiting(who).reduce((n, x) => n + x.items.length, 0),
    async sendWaiting(person, cookie) {
      let sent = 0, reason = null; const chains = [];
      for (const x of waiting(person.id)) for (const i of [...x.items]) {
        const r = await send(cookie, x.place, x.places, i);
        // The same key with other words: the engine already has a version of this from just before the crash.
        if (r.ok || (r.status === 409 && r.code === "key")) { sent++; if (r.chain) chains.push(r.chain); unsent.done(x.id, i.key); } else { reason = r.reason; if (r.drop) unsent.done(x.id, i.key); }
      }
      const left = waiting(person.id).reduce((n, x) => n + x.items.length, 0); log("waiting_sent", { sent, left }); return { sent, left, reason, chains };
    },
    async close(ms = 9000) { clearInterval(again); clearInterval(watch); await Promise.race([Promise.all([...calls.values()].map((c) => end(c, "service"))), new Promise((r) => setTimeout(r, ms))]); for (const c of calls.values()) for (const s of c.streams) s.end(); },
  };
}
