// What does the caller want? Asks the model (lib/mind.mjs) and remembers the question until it is settled, so that no word is lost on the way.
// The model only sorts and answers. Reading back, yes and no, and passing on stay in talk.mjs and brief.mjs. If it is slow, fails or its money is used up, `null` comes back: then today's rules go on.

/** turn(o) -> { report, say, end, urgent }, or throws. now(): what the model may know about the call at this moment. */
export function makeJudge({ turn, now, log = () => {} }) {
  let ahead = null, going = null;
  const run = (text) => { const stop = new AbortController(), from = Date.now(), one = { text, stop };
    one.answer = Promise.resolve().then(() => turn({ ...now(), text, signal: stop.signal })).then((r) => { log("judged", { ms: Date.now() - from, report: Boolean(r.report), say: Boolean(r.say), end: r.end === true, urgent: r.urgent === true }); return r; }, (e) => { if (!stop.signal.aborted) log("judge_failed", { code: ["slow", "spent", "failed", "bad_answer"].includes(e?.code) ? e.code : "error", ms: Date.now() - from }); return null; });
    return one; };
  return {
    /** The caller has probably finished: begin already. Used only if exactly these words become final. */
    early(text) { if (going || ahead?.text === text) return; ahead?.stop.abort(); ahead = run(text); },
    /** The words nobody has sorted yet. Until then they count as a report that wasn't passed on. */
    get open() { return going?.text ?? ""; },
    get waiting() { return going?.answer ?? null; },
    /** More was said before the answer came: both together are asked about. -> { text, result }, or undefined when newer words took its place. */
    async ask(text) {
      const all = going ? `${going.text} ${text}` : text; going?.stop.abort(); const mine = going = ahead?.text === all ? ahead : (ahead?.stop.abort(), run(all)); ahead = null;
      const result = await mine.answer; if (going !== mine) return undefined; going = null; return { text: all, result };
    },
    /** The call is over: what became of the words that are still open, and of these last ones? */
    async settle(text) { if (text || !going) return this.ask(text); const mine = going; const result = await mine.answer; if (going === mine) going = null; return { text: mine.text, result }; },
    /** Somebody pressed a button, or the call is over: the answer isn't wanted any more. */
    drop() { going?.stop.abort(); ahead?.stop.abort(); going = ahead = null; },
  };
}
