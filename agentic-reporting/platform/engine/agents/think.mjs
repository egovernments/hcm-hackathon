// The one way to a model. Mode, number of calls at once, time and money are decided here, before anything is sent.
import { AgentProblem, noRecord } from "./problem.mjs";
import { wasCleared } from "./keep.mjs";
import { worstPrice } from "./spend.mjs";

export const AT_ONCE = 4;

/** think({ purpose, prompt, input, signal, left, before, urgent }) -> { json, use: { tokens_in, tokens_out, usd, ms } }, or an AgentProblem with `use`. */
export function makeThink({ provider, spend, mode, atOnce = AT_ONCE }) {
  let running = 0;
  const waiting = [];
  /** Urgent work (a rule about a child's health, CONTRACT.md 12.53) goes first, and one place is kept free for it. */
  const next = () => { const i = waiting.findIndex((w) => w.urgent); return i >= 0 ? (running < atOnce ? i : -1) : waiting.length && running < Math.max(1, atOnce - 1) ? 0 : -1; };
  const go = () => { for (let i; (i = next()) >= 0;) { running++; waiting.splice(i, 1)[0].start(); } };
  const free = () => { running--; go(); };
  /** `spare`: only if a place is free at once and nobody waits for one. */
  function place(signal, urgent, spare) {
    if (spare && (waiting.length || running >= (urgent ? atOnce : Math.max(1, atOnce - 1)))) throw new AgentProblem("no_place", "No place is free.");
    return new Promise((start, no) => {
      const late = () => no(new AgentProblem("slow", "The time was up while other calls went first.", { tokens_in: 0, tokens_out: 0, usd: 0, ms: 0 }));
      if (signal.aborted) return late();
      const mine = { urgent, start };
      waiting.push(mine);
      signal.addEventListener("abort", () => { const i = waiting.indexOf(mine); if (i >= 0) { waiting.splice(i, 1); late(); } }, { once: true });
      go();
    });
  }
  /** `left` says how much time there is for a new call. `before` is called right before the call, with the reserved price; if it throws, nothing is sent. */
  async function think({ purpose, prompt, input, signal, left = () => Infinity, before, urgent = false, spare = false }) {
    if (!wasCleared(input)) throw new AgentProblem("kept_from_model", "Nobody has checked whether these words may go to a model.");
    await place(signal, urgent, spare);
    const began = performance.now();
    let held = null, reserved = 0;
    try {
      allowed(mode);
      // An answer can't come any more in the last moments, but the call would be paid all the same.
      if (left() <= 0) throw new AgentProblem("slow", "There was not enough time left for a call.");
      if (provider.paid && !provider.budgetElsewhere) {
        if (!spend) throw noRecord();
        reserved = worstPrice(provider.name, prompt, prompt.maxTokens);
        held = spend.reserve(provider.name, reserved);
      }
      try { before?.(reserved); } catch (e) { if (held) spend.settle(held, 0); held = null; throw e; }
      const r = await inTime(provider.ask({ ...prompt, purpose, input, signal }), signal);
      if (held) spend.settle(held, r.use.usd);
      return { json: r.json, use: { ...r.use, ms: Math.round(performance.now() - began) } };
    } catch (e) {
      if (!(e instanceof AgentProblem)) throw e;
      if (held && e.use.usd !== undefined) spend.settle(held, e.use.usd);     // otherwise it stays at the worst price: it may have been billed
      e.use = { tokens_in: 0, tokens_out: 0, ...e.use, usd: e.use.usd ?? (held ? reserved : 0), ms: Math.round(performance.now() - began) };
      throw e;
    } finally { free(); }
  }
  think.provider = provider;
  return think;
}

function allowed(mode) {
  let m; try { m = mode(); } catch { m = null; }
  m = m?.mode ?? m;
  if (!["log_only", "ask_first", "normal"].includes(m)) throw new AgentProblem("stopped", "The engine is stopped.");
}
/** The answer, or "slow" when the time is up, even if the provider doesn't listen to the signal. */
function inTime(answer, signal) {
  answer.catch(() => {});
  return Promise.race([answer, new Promise((_, no) => {
    const late = () => no(new AgentProblem("slow", "The model took too long."));
    if (signal.aborted) late(); else signal.addEventListener("abort", late, { once: true });
  })]);
}
