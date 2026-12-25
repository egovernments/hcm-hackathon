// The functions the other parts use (CONTRACT.md, section 9).
//   import { agents, handle, judge, start, stop } from "../agents/api.mjs";
//   await start({ mode })   mode: the gate's mode(). Without start() every model call counts as stopped.
import * as core from "../core/api.mjs";
import { makeAgents } from "./agents.mjs";
import { claude, litellm, MODEL, THROUGH_LITELLM } from "./claude.mjs";
import { loadAgents } from "./load.mjs";
import { AgentProblem } from "./problem.mjs";
import { openSpend } from "./spend.mjs";
import { makeStandBy } from "./standby.mjs";
import { standIn } from "./standin.mjs";
import { makeThink } from "./think.mjs";

const list = loadAgents();
let spend = null, mode = () => "stopped";
let all = build(standIn("off"));
function build(provider) { return makeAgents({ core, agents: list, standBy: provider.paid ? makeStandBy(standIn()) : null, think: makeThink({ provider, spend, mode: () => mode() }) }); }

/** Settings: ENGINE_THINK (stand-in, off, slow, nonsense, hostile). The real model only with ENGINE_REAL_MODEL, and either
 *  ENGINE_MODEL_URL and ENGINE_MODEL_KEY (LiteLLM, which holds the budget) or ENGINE_SPEND_FILE (straight to Anthropic, our own limit). */
export async function start({ mode: m, env = process.env } = {}) {
  const real = env.ENGINE_REAL_MODEL, through = real ? litellm(env) : null, known = through ? THROUGH_LITELLM : [MODEL];
  if (real && !known.includes(real)) throw new Error(`ENGINE_REAL_MODEL can only be ${known.join(" or ")}.`);
  if (through && env.ENGINE_SPEND_FILE) throw new Error("LiteLLM holds the budget: set either ENGINE_MODEL_URL or ENGINE_SPEND_FILE, not both.");
  if (real && env.ENGINE_THINK) throw new Error("Set either ENGINE_REAL_MODEL or ENGINE_THINK, not both.");
  if (typeof m !== "function") throw new Error("The agents need the gate's mode().");
  stop();
  // Without a usable record the engine still starts: no paid call, and people get the fixed messages. What is wrong with the record stands in the server's log.
  if (real && !through) try { spend = openSpend(env.ENGINE_SPEND_FILE); } catch (e) { if (!(e instanceof AgentProblem)) throw e; }
  mode = m;
  all = build(real ? await claude({ model: real, through }) : standIn(env.ENGINE_THINK || "stand-in"));
}
export function stop() { mode = () => "stopped"; spend?.close(); spend = null; }
export const handle = (...a) => all.handle(...a);
export const judge = (...a) => all.judge(...a);
/** As in agents.yaml, one for each district, plus id, place and reports_to. */
export const agents = () => all.agents();
/** Also for the gate's own check of outgoing texts: -> list of problems, empty when the text may go out. */
export { textProblems } from "./check.mjs";
/** matter(id, language): what a message was about, in a few words. render({ pattern, parts, place, facts, language, values: { count, list } }) -> { text, language, native_read }: the finished message in the recipient's language. */
export { languages, matter, render } from "./patterns.mjs";
/** The report by call: spokenReport({ area, reports, step, now }) -> { text, report, question, seconds, language, translated }; spokenReply(which, { step }): the sentence after the answer. */
export { spokenLine, spokenReply, spokenReport } from "./spoken.mjs";
/** kindOfCall(text, { health, shortage }) -> "health", "shortage", "refusal", "data" or "other", for that report. */
export { kindOfCall } from "./kinds.mjs";
