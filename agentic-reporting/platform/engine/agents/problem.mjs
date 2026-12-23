/** Why an agent has no answer. `code` goes into the log; `usd` and `tokens` are what the failed call cost all the same. */
export class AgentProblem extends Error {
  constructor(code, message, use = {}) { super(message); this.name = "AgentProblem"; this.code = code; this.use = use; }
}
// not_needed and no_place stay inside or stand beside an answer; the rest are reasons for no answer:
// off, stopped, budget, slow, busy, unavailable, key, refused, nonsense, rejected, no_pattern, outside_area, unknown_agent
/** Trying once more can only help with these. */
export const WORTH_A_RETRY = new Set(["nonsense", "rejected", "busy", "unavailable"]);
