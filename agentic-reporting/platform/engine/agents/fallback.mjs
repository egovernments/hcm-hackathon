// What the boss is told when the model gave nothing usable: a fixed pattern. Only the place changes, and it comes from the event.
import { fixedFor, render } from "./patterns.mjs";

export function fallback({ agent, event }) {
  const pattern = fixedFor(event.type), { text } = render({ pattern, place: event.place });
  // Even if the rule doesn't list a message: the gate refuses it then, and the refusal is in the log.
  return { finding: text, finding_pattern: pattern, reason: "The agent had no usable answer, so this is the fixed message.", facts_used: [], proposals: [{ action: "message.staff", role: agent.reports_to.role, place: event.place, pattern, text }] };
}
