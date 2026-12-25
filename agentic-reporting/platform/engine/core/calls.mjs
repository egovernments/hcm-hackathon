// Calls in both directions ("Reports by call" in ../README.md): what was reported by call, as data, and the ringing of the page of the one person a call is for.
// Everything about a call stands in the log. In memory are only two things a restart may forget: who has the page open, and a "busy" that keeps it ringing longer.
import { ANSWERED_BY, MAX_TEXT } from "./event.mjs";
import { HttpError } from "./http/answer.mjs";

export const KINDS = { shortage: "medicine running out", refusal: "people refusing", health: "side effect or illness", data: "phone or data problem", other: "something else" };
export const RING_MS = 30_000, BUSY_MS = 5 * 60_000, TALK_MS = 10 * 60_000;
const REPORTS = ["report.received", "stock.reported_out", "side_effect.reported", "refusal.reported"], STATES = ["call.busy", "call.picked_up", "call.answered", "call.not_answered", "call.missed"];
const over = (text) => new HttpError(409, "over", text), form = (text) => new HttpError(400, "form", text);

/** Anything but the exact word is a mistake and says so; it never quietly means "on". */
export function callsOn(env = process.env) {
  if (!env.ENGINE_CALLS || env.ENGINE_CALLS === "off") return false;
  if (env.ENGINE_CALLS !== "on") throw new Error("ENGINE_CALLS can only be on or off.");
  return true;
}

/** seconds(): real time in ms, another one in tests. */
export function makeCalls(core, { seconds = Date.now } = {}) {
  const gate = () => core.parts.gate, agents = () => core.parts.agents, run = () => core.now().run;
  const here = new Map(), longer = new Map(); // post -> when its page last asked; call -> until when it rings
  const post = (x) => `${x.role}|${x.place ?? ""}`;
  const started = (id) => core.log.byKey("gate", `started:${id}`);
  const events = (type) => core.read({ run: run(), type, latest: true, limit: 5000 });

  /** What the gate collected for this action (`call.collected`): the reports, what was asked and the step that belongs to it. It stands further up in the same story. */
  function collected(id) {
    let next = [started(id)];
    for (let i = 0; i < 10 && next.length; i++) { const hit = next.find((e) => e?.type === "call.collected"); if (hit) return hit; next = next.flatMap((e) => (e?.causes ?? []).map((c) => core.get(c))).filter(Boolean); }
    return null;
  }
  /** Every call out of this run, newest first, as the log has it. */
  function all() {
    const later = events(STATES);
    return events(["call.ringing"]).map((e) => {
      const own = later.filter((x) => x.data.call === e.id).reverse(), last = own.findLast((x) => x.type !== "call.busy");
      const state = !last ? "ringing" : last.type === "call.picked_up" ? "picked_up" : "over", picked = own.find((x) => x.type === "call.picked_up");
      return { id: e.id, event: e, to: e.data.to, state, last, picked, busy: own.some((x) => x.type === "call.busy"), until: longer.get(e.id) ?? Date.parse(e.recorded_at) + RING_MS };
    });
  }
  const write = (type, c, actor, data) => core.append({ type, source: "core", key: `${type}:${c.id}`, stand_in: false, trust: "trusted", actor, place: c.event.place, campaign: c.event.campaign, cause: c.id, data: { call: c.id, action_id: c.event.data.action_id, to: c.to, ...data } });

  /**
   * What a report is about, once the agents have read it: they understand wordings the word lists don't know. Their clear yes about health always counts, their yes to "a medicine ran out"
   * only where the words gave nothing. What differs from the report's own `kind` is written down as `call.sorted`, so that everybody who reads the log has the same kind.
   */
  function sorted(reports) {
    const said = new Map(); for (const a of events(["agent.answered"])) if (a.data.purpose === "judge" && a.data.answer === "yes") said.set(`${a.data.for} ${a.data.kind}`, a);
    return new Map(reports.map((e) => {
      const health = said.get(`${e.id} judge`), shortage = said.get(`${e.id} stock`);
      return [e.id, health && e.data.kind !== "health" ? { kind: "health", why: health } : !health && shortage && e.data.kind === "other" ? { kind: "shortage", why: shortage } : { kind: e.data.kind }];
    }));
  }
  const byCall = (place) => core.read({ run: run(), type: REPORTS, ...(place && { place }), latest: true, limit: 5000 }).reverse().filter((e) => e.data.channel === "call" && KINDS[e.data.kind]);

  /**
   * What was reported by call in a place and everything inside it. Only the present run and only the channel `call`. No words of a caller are in it.
   * `from`, `to`: campaign time, both may be left out. `open: true`: only what no call has told anybody yet. `ids`: exactly these reports.
   */
  function report({ place, from, to, open = false, ids }) {
    const told = new Set(open ? events(["call.collected"]).flatMap((e) => e.data.reports) : []), only = ids && new Set(ids);
    const list = byCall(place)
      .filter((e) => !told.has(e.id) && (!only || only.has(e.id)) && (!from || e.at >= from) && (!to || e.at <= to));
    const kinds = sorted(list), kindOf = (e) => kinds.get(e.id).kind;
    const count = (of) => { const m = new Map(); for (const e of list) m.set(of(e), (m.get(of(e)) ?? 0) + 1); return [...m]; };
    const confirmed = list.filter((e) => e.data.confirmed === true).length;
    return {
      place, count: list.length, confirmed, unconfirmed: list.length - confirmed, first_at: list[0]?.at ?? null, last_at: list.at(-1)?.at ?? null,
      kinds: count(kindOf).map(([id, n]) => ({ id, label: KINDS[id], count: n })), places: count((e) => e.place).map(([p, n]) => ({ place: p, count: n })),
      reports: list.map((e) => ({ id: e.id, at: e.at, place: e.place, kind: kindOf(e), confirmed: e.data.confirmed === true, caller: e.actor.id })),
    };
  }

  /** The gate's connector for `call`. "ok" means that it rings, not that anybody heard it. */
  const line = {
    stand_in: false, own_page: true,
    async send({ key }) {
      const s = started(key); if (!s) return { ok: false, reason: "This call isn't in the log." };
      const { to, text } = s.data, { question, step } = collected(key)?.data ?? {};
      const e = core.append({ type: "call.ringing", source: "core", key: `ring:${key}`, stand_in: false, trust: "trusted", actor: { kind: "connector", id: "call" }, place: s.place, campaign: s.campaign, cause: s.id,
        data: { action_id: key, to: { role: to.role, role_label: to.role_label, place: to.place ?? null }, text, ...(question && { question }), ...(step && { step }) } });
      return { ok: true, id: e.id };
    },
  };

  /** The step that waits for this person's yes. The gate says which one belongs to the call; whether it's still open, it says now. */
  function stepOf(c, who) {
    const s = c.event.data.step, asked = s?.asked;
    if (c.state === "over") return null;
    if (s?.desk) { const now = gate()?.warehouse.step(who, { place: s.place, reports: collected(c.event.data.action_id)?.data.reports ?? [] }); return now; }
    const r = asked && gate()?.waiting(who).items.find((x) => x.id === asked && x.can_answer);
    return r ? { asked, contents_hash: r.contents_hash, label: r.action.label } : null;
  }
  function show(c, who) {
    const r = report({ place: c.event.place, ids: collected(c.event.data.action_id)?.data.reports ?? [] });
    return { id: c.id, state: c.state, place: c.event.place, since: c.event.at, rings_until: new Date(c.until).toISOString(), text: c.event.data.text, question: c.event.data.question ?? null, step: stepOf(c, who),
      report: { ...r, reports: r.reports.map(({ caller, ...x }) => x) } };
  }
  const forThem = (who) => all().filter((c) => post(c.to) === post(who));

  /** GET /api/calls. Asking is also how the engine knows that this person has the page open. */
  function list(who) {
    here.set(post(who), seconds());
    return { on: true, answered_by: ANSWERED_BY, calls: forThem(who).filter((c) => c.state !== "over" && !(c.state === "ringing" && seconds() >= c.until)).reverse().map((c) => show(c, who)) };
  }

  const find = (who, id) => forThem(who).find((c) => c.id === id) ?? (() => { throw new HttpError(404, "not_found", "There is no such call."); })();
  const DO = {
    picked_up(c, who, b, me) {
      if (c.picked) { if (c.state === "picked_up" && c.picked.actor.id === who.id && (c.picked.data.key ?? null) === (b.key ?? null)) return; throw over("Somebody has already picked up this call."); }
      if (c.state !== "ringing" || seconds() >= c.until) throw over("This call is over.");
      write("call.picked_up", c, me, { ...(b.key && { key: b.key }) });
    },
    busy(c, who, b, me) {
      if (c.state !== "ringing" || seconds() >= c.until) throw over("This call is over.");
      longer.set(c.id, Math.min(seconds() + RING_MS, Date.parse(c.event.recorded_at) + BUSY_MS));
      if (!c.busy) write("call.busy", c, me);
    },
    declined(c, who, b, me) {
      if (c.last?.type === "call.missed" && c.last.data.reason === "declined") return;
      if (c.state !== "ringing") throw over("This call is over.");
      write("call.missed", c, me, { reason: "declined" });
    },
    ended(c, who, b, me) {
      if (c.last?.type === "call.not_answered") return;
      if (c.state !== "picked_up") throw over("This call is over.");
      write("call.not_answered", c, me, { reason: "ended", ...(b.words !== undefined && { said: true }) });
    },
    answered(c, who, b, me) {
      if (!["understood", "yes", "no"].includes(b.answer)) throw form('"answer" is understood, yes or no.');
      if (!ANSWERED_BY.includes(b.by)) throw form('"by" is voice, button or typed.');
      const reply = (step) => agents()?.spokenReply?.(b.answer, { step })?.text ?? null, step = c.event.data.step ?? null;
      if (c.last?.type === "call.answered") { if (c.last.data.answer === b.answer) return reply(step); throw over("This call was already answered."); }
      if (c.state !== "picked_up") throw over("This call is over.");
      if (b.answer !== "understood") {
        if (!step) throw form("Nothing was asked in this call.");
        // The same door as the button in Campaign live: if it says no, nothing is written here either.
        try {
          if (!step.desk) gate().answer({ asked: step.asked, who, yes: b.answer === "yes", contents_hash: b.contents_hash });
          else if (b.answer === "yes") gate().warehouse.answer(who, { place: step.place, reports: collected(c.event.data.action_id)?.data.reports ?? [], key: `call:${c.id}`, by: b.by, contents_hash: b.contents_hash }); // after a no nothing was ever proposed
        } catch (e) { throw e.status === 409 ? over(e.message) : e; }
      }
      write("call.answered", c, me, { answer: b.answer, by: b.by });
      return reply(step);
    },
  };
  /** What the officer said in the call beyond the answer (CONTRACT.md, 68), checked before anything is written. */
  function ownWords(b) {
    if (b.words === undefined) { if (b.typed !== undefined) throw form('"typed" belongs to "words".'); return null; }
    if (!["answered", "ended"].includes(b.do)) throw form('"words" belong to an answer or to the end of the call.');
    if (typeof b.words !== "string" || !b.words.trim() || b.words.length > MAX_TEXT) throw form(`"words" is a text of up to ${MAX_TEXT} characters.`);
    if (b.typed !== undefined && typeof b.typed !== "boolean") throw form('"typed" is true or false.');
    return { text: b.words, typed: b.typed === true };
  }
  /** POST /api/calls/ID. `keep(who, call, words)` stores the officer's own words, as something a person wrote (http/writing.mjs). */
  function act(who, id, b, keep) {
    if (!Object.hasOwn(DO, b.do)) throw form(`"do" is one of ${Object.keys(DO).join(", ")}.`);
    if (b.key !== undefined && !/^[\w.:-]{8,100}$/.test(b.key)) throw form('"key" has 8 to 100 letters and digits.');
    const words = ownWords(b); here.set(post(who), seconds());
    const said = DO[b.do](find(who, id), who, b, { kind: "person", id: who.id, role: who.role });
    if (words) keep(who, find(who, id).event, words); // under the call's own key: sending the same again changes nothing
    return { call: show(find(who, id), who), say: said ?? null, ...(words && { kept: true }) };
  }

  /** Once a second. Real time from the log, so a restart in between loses no call: it's then written down as not picked up. */
  function tick() {
    const list = byCall(), kinds = sorted(list);
    for (const e of list) { const { kind, why } = kinds.get(e.id); if (why) core.append({ type: "call.sorted", source: "core", key: `sorted:${e.id}:${kind}`, stand_in: false, trust: "trusted", actor: { kind: "system", id: "core" }, place: e.place, campaign: e.campaign, cause: why.id, data: { report: e.id, kind, before: e.data.kind } }); }
    for (const c of all()) {
      const system = { kind: "system", id: "core" };
      if (c.state === "ringing" && seconds() >= c.until) write("call.missed", c, system, { reason: (here.get(post(c.to)) ?? 0) >= Date.parse(c.event.recorded_at) ? "time" : "not_signed_in" });
      if (c.state === "picked_up" && seconds() >= Date.parse(c.picked.recorded_at) + TALK_MS) write("call.not_answered", c, system, { reason: "time" });
    }
  }
  return { report, line, list, act, tick };
}
