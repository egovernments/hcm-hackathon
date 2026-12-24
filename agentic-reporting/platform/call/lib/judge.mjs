// What does the caller want? Asks the model (lib/mind.mjs) and remembers the question until it is settled, so that no word is lost on the way.
// The model only sorts and answers. Reading back, yes and no, and passing on stay in talk.mjs and brief.mjs. If it is slow, fails or its money is used up, `null` comes back: then today's rules go on.

/** ms. The model has a limit of its own; this one holds if no answer comes at all. */
const NEVER = 15_000;
/**
 * turn(o) -> { report, say, end, urgent }, or throws. now(): what the model may know about the call at this moment.
 * state(): the report as it stands. Every answer belongs to the state it was asked for: if the caller has changed the report since, the same words are asked about again, and the old answer is never used.
 */
export function makeJudge({ turn, now, state = () => "", log = () => {} }) {
  let ahead = null, going = null;
  const run = (text) => { const stop = new AbortController(), from = Date.now(), one = { text, stop, state: state() }, late = new Promise((_, no) => { const end = () => no(Object.assign(new Error("No answer."), { code: "slow" })); one.timer = setTimeout(end, NEVER); stop.signal.addEventListener("abort", end, { once: true }); });
    one.answer = Promise.race([Promise.resolve().then(() => turn({ ...now(), text, signal: stop.signal })), late]).finally(() => clearTimeout(one.timer)).then((r) => { log("judged", { ms: Date.now() - from, report: Boolean(r.report), say: Boolean(r.say), end: r.end === true, urgent: r.urgent === true }); return r; }, (e) => { if (!stop.signal.aborted) log("judge_failed", { code: ["slow", "spent", "failed", "bad_answer"].includes(e?.code) ? e.code : "error", ms: Date.now() - from }); return null; });
    return one; };
  /** The call and its end may both wait for the same answer. */
  const settled = (one) => (one.settled ??= current(one));
  async function current(mine) {
    for (;;) { const result = await mine.answer; if (going !== mine) return undefined; if (mine.state === state()) { going = null; return { text: mine.text, result }; } mine.stop.abort(); mine = going = Object.assign(run(mine.text), { settled: mine.settled }); }
  }
  return {
    /** The caller has probably finished: begin already. Used only if exactly these words become final. */
    early(text) { if (going || ahead?.text === text) return; ahead?.stop.abort(); ahead = run(text); },
    /** The words nobody has sorted yet. Until then they count as a report that wasn't passed on. */
    get open() { return going?.text ?? ""; },
    get waiting() { return going?.answer ?? null; },
    /** More was said before the answer came: both together are asked about. -> { text, result }, or undefined when newer words took its place. */
    async ask(text) {
      const all = going ? `${going.text} ${text}` : text; going?.stop.abort(); going = ahead?.text === all && ahead.state === state() ? ahead : (ahead?.stop.abort(), run(all)); ahead = null; return settled(going);
    },
    /** The call is over: what became of the words that are still open, and of these last ones? */
    async settle(text) { if (text || !going) return this.ask(text); return settled(going); },
    /** Somebody pressed a button, or the call is over: the answer isn't wanted any more. */
    drop() { going?.stop.abort(); ahead?.stop.abort(); going = ahead = null; },
  };
}
