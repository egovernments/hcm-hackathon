// "Contact the warehouse" within a call: which place, the engine's own question read aloud, a clear yes, and what came of it. The engine alone decides who may do it, and it words the question; nothing goes out before the yes.
import { answerIn, beyond, clear, denied, yesWithAmount } from "./words.mjs";
import { named } from "./places.mjs";

export const DEPOT = {
  where: "Which place needs medicine?",
  yes: "Shall the warehouse be asked? Please say yes or no.",
  amount: "I can only ask without an amount. Shall I ask without it?",
  kept: "What you just said isn't passed on yet. I'll come back to it.",
  no: "All right. The warehouse isn't asked.",
  unanswered: "I didn't hear a yes, so the warehouse isn't asked.",
  away: "I can't reach the warehouse request right now. Nothing was asked.",
  unsure: "I don't know whether that got through. Please look in Campaign live.",
  may_not: "Your sign-in can't ask the warehouse.",
};
/** ms. If the question had to be asked anew, a spoken yes that comes sooner still belonged to the one before. */
const HEARD = 1200;
/** The place was put right after the wish was heard ("No, Mavimorno"): the report as it was passed on names the place to ask for. Not clear which: place null, and the desk asks. null: the report is about another place than the only one this person may ask for, so nothing is offered. */
export function placeFrom(wish, report, places, known = []) {
  const last = (p) => p.split("/").at(-1), mine = places.map(last), at = wish.place && last(wish.place), all = named(report, [...new Set([...mine, ...known])]), here = all.filter((p) => !notIn(report, p));
  if (!at || !all.length || here.includes(at)) return wish;
  const hit = here.filter((p) => mine.includes(p)); if (!hit.length && mine.length < 2) return null;
  return { ...wish, place: hit.length === 1 ? hit[0] : null };
}
/** "Not in Belozu, in Mavimorno the tablets are used up": the first place is named, but it isn't the one. */
const notIn = (text, place) => new RegExp(`\\bnot (?:in |at |from )?${place.replace(/[^\p{L}\p{N} ]/gu, ".")}(?![\\p{L}\\p{N}])`, "iu").test(text);
/**
 * depot: { check(order) -> { ok, question, contents_hash, state } | { ok: false, code, say? }, send(order) -> { ok, state, say } | { ok: false, code, say? } }, both as the person who is on the line
 * places(): paths this person may ask for. say(text, then), after(ms, what), done(): the conversation around it (talk.mjs)
 */
export function makeOrder({ id, depot, places, say, after, wait, changed, done, keep = () => {} }) {
  let now = null, n = 0, busy = null, asked = 0; const last = (p) => p.split("/").at(-1), path = (name) => places().find((p) => p === name || last(p) === name) ?? null;
  const over = (text, result) => { now = { ...now, step: "over", ...result }; say(text, done); changed(); };
  const waitForAnswer = () => after(wait, () => { if (++now.asked > 1) over(DEPOT.unanswered); else say(open(), waitForAnswer); });
  const open = () => (now.step === "place" ? DEPOT.where : now.step === "yes" ? DEPOT.yes : "");
  async function check() {
    const mine = now; mine.step = "checking"; changed(); const r = await depot.check(mine).catch(() => ({ ok: false })); if (now !== mine || mine.step !== "checking") return; const lead = mine.kept ? `${DEPOT.kept} ` : ""; mine.kept = false;
    if (!r.ok) return over(lead + (r.say ?? DEPOT.away)); Object.assign(mine, { step: "yes", asked: 0, question: r.question, ref: `q${++asked}`, since: Date.now(), second: Boolean(mine.ref), contents_hash: r.contents_hash, again: mine.again || r.state === "already" }); say(lead + r.question, waitForAnswer); changed();
  }
  /** Only from here something goes out: a clear yes to exactly the question that was read. */
  async function sent(by) {
    if (now?.step !== "yes") return; const mine = now; mine.step = "sending"; changed(); let r = await depot.send({ ...mine, by }).catch(() => ({ ok: false, code: "lost" }));
    if (r.code === "lost") r = await depot.send({ ...mine, by }).catch(() => ({ ok: false, code: "lost" })); // the same key: never twice
    if (now !== mine) return; if (r.code === "changed" || r.code === "already") { mine.again = mine.again || r.code === "already"; return check(); }
    over(r.ok ? r.say : r.code === "lost" ? DEPOT.unsure : r.say ?? DEPOT.away, { state: r.ok ? r.state : null, result: r.ok ? r.say : null });
  }
  const order = {
    /** Still to be settled in this call. */
    get open() { return Boolean(now) && now.step !== "over"; }, get sending() { return now?.step === "sending"; },
    question: () => [open(), waitForAnswer],
    /** wanted: { place: name or path, medicine, quantity, again }, whatever of it was said */
    async begin(wanted = {}) {
      const place = path(wanted.place) ?? (places().length === 1 ? places()[0] : null); now = { place, medicine: wanted.medicine ?? null, quantity: wanted.quantity ?? null, again: wanted.again === true, asked: 0, key: `call:${id}:warehouse:${++n}` };
      if (!places().length) return over(DEPOT.may_not); if (place) return check(); now.step = "place"; say(DEPOT.where, waitForAnswer); changed();
    },
    async choose(which) { if (now?.step !== "place") return; const p = path(which); if (!p) return; now.place = p; await check(); },
    /** By button only with the number of the question that was on the screen: a second quick click never answers the next question. */
    yes(by, ref) { if (now?.step !== "yes" || (by === "button" && ref !== now.ref)) return false; if (by === "voice" && now.second && Date.now() - now.since < HEARD) { say(DEPOT.yes, waitForAnswer); return false; } busy = sent(by); return true; }, get busy() { return busy; },
    no() { if (order.open && !order.sending) over(DEPOT.no); },
    /** -> true if the words were an answer to this; otherwise somebody else has to understand them. */
    answer(text, counts = true) {
      const { answer, more } = answerIn(text);
      if (now.step === "place") { const hit = named(text, places().map(last)); if (hit.length === 1 && !denied(text, places().map(last))) { if (beyond(text, hit)) { keep(text); now.kept = true; } void order.choose(hit[0]); return true; } if (answer === "no" && !more) { order.no(); return true; } return false; }
      if (now.step !== "yes") return false; const clearly = clear(text, now.question); if (!clearly && yesWithAmount(text)) { const news = beyond(text, places().map(last), true); if (news) keep(text); say(`${news ? `${DEPOT.kept} ` : ""}${DEPOT.amount}`, waitForAnswer); return true; }
      if (clearly === "yes" && !counts) { say(now.question, waitForAnswer); return true; } if (clearly === "yes") void order.yes("voice"); else if (clearly === "no") order.no(); else return false; return true;
    },
    drop() { if (order.open && !order.sending) { now = null; changed(); } },
    view: () => now && { step: now.step, place: now.place, places: now.step === "place" ? places() : [], question: now.question ?? null, ref: now.step === "yes" ? now.ref : null, state: now.state ?? null, result: now.result ?? null },
  };
  return order;
}
