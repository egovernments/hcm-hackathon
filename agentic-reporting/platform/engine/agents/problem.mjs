/** Why an agent has no answer. `code` goes into the log; `usd` and `tokens` are what the failed call cost all the same. */
export class AgentProblem extends Error {
  constructor(code, message, use = {}) { super(message); this.name = "AgentProblem"; this.code = code; this.use = use; }
}
// not_needed and no_place stay inside or stand beside an answer; the rest are reasons for no answer:
// off, stopped, budget, slow, busy, unavailable, key, refused, nonsense, rejected, no_pattern, kept_from_model, outside_area, unknown_agent
/** No paid call because the costs can't be recorded or worked out. For the gate that is the same as a used-up budget, so the code is, too; `because` tells them apart where people read it.
 *  The detail is only for the server's log, without paths. */
export function noRecord(detail) {
  if (detail) console.error(`agents: no paid calls. ${detail.replace(/\/[^\s)]+/g, "(path)")}`);
  return Object.assign(new AgentProblem("budget", "The AI model can't be used at the moment."), { because: "no_record" });
}
/** Trying once more can only help with these. */
export const WORTH_A_RETRY = new Set(["nonsense", "rejected", "busy", "unavailable"]);
