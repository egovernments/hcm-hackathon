// Stand-ins for the channels to the outside. They send nothing: each call becomes one line in outbox.jsonl, before the answer.
// A real provider replaces one of them with the same form: { stand_in: false, send({ key, to, body }) -> { ok, id } }.
import { appendFileSync } from "node:fs";
import { CONNECTORS } from "./actions.mjs";

export function standIns({ outbox, delayMs = 0 } = {}) {
  return Object.fromEntries(CONNECTORS.map((connector) => [connector, {
    stand_in: true,
    async send({ key, to, body }) {
      if (outbox) appendFileSync(outbox, `${JSON.stringify({ key, action_id: key, connector, to, body })}\n`);
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
      return { ok: true, id: `stand-in:${connector}:${key}` };
    },
  }]));
}
