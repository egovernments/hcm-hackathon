// The real model. The only file that knows Anthropic's SDK, loaded only when the real model is switched on.
// The key comes from the environment, is read by the SDK alone, and is never logged or passed on.
import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import { AgentProblem } from "./problem.mjs";
import { price } from "./spend.mjs";

export const MODEL = "claude-sonnet-5-6";

export async function claude({ client, sdk } = {}) {
  sdk ??= (await import("@anthropic-ai/sdk")).default;
  // Node gives each address of the service 250 ms and then drops it for the next one. That time also runs while this process waits for the
  // processor, so on a busy machine a good connection was thrown away for an address that refuses us (IPv6). Seen on 23 December 2026.
  setDefaultAutoSelectFamilyAttemptTimeout(2000);
  // No retries inside the SDK: each one could be billed, and every paid call must be reserved first.
  client ??= new sdk({ maxRetries: 0 });
  return {
    name: MODEL, paid: true,
    async ask({ system, content, schema, maxTokens, signal }) {
      let r;
      try {
        r = await client.messages.create({ model: MODEL, max_tokens: maxTokens, system, messages: [{ role: "user", content }],
          output_config: { effort: "low", format: { type: "json_schema", schema } } }, { signal, maxRetries: 0 });
      } catch (e) { throw translated(e, sdk); }
      const use = { tokens_in: (r.usage.input_tokens ?? 0) + (r.usage.cache_read_input_tokens ?? 0) + (r.usage.cache_creation_input_tokens ?? 0), tokens_out: r.usage.output_tokens, usd: price(MODEL, r.usage) };
      if (r.stop_reason === "refusal") throw new AgentProblem("refused", "The model declined to answer.", use);
      // max_tokens and schema_enforcement_failed: the text may be cut short, so it is never read
      if (r.stop_reason !== "end_turn") throw new AgentProblem("nonsense", `The model stopped early (${r.stop_reason}).`, use);
      const said = r.content.findLast((b) => b.type === "text")?.text;
      try { return { json: JSON.parse(said), use }; }
      catch { throw new AgentProblem("nonsense", "The answer is not JSON.", use); }
    },
  };
}

/** The network's own code, such as ECONNRESET, and nothing else of its message. */
function network(e) {
  for (let c = e, n = 0; c && n < 5; c = c.cause ?? c.errors?.[0], n++) if (typeof c.code === "string" && /^[A-Z][A-Z_]{2,40}$/.test(c.code)) return ` (${c.code})`;
  return "";
}
/** Only the kind of error is passed on. The service's own words could repeat parts of the request. */
function translated(e, sdk) {
  const free = { usd: 0 };       // refused before any work was done; everything else stays reserved at its worst price
  if (e instanceof sdk.APIUserAbortError || e instanceof sdk.APIConnectionTimeoutError) return new AgentProblem("slow", "The model took too long.");
  if (e instanceof sdk.AuthenticationError || e instanceof sdk.PermissionDeniedError) return new AgentProblem("key", "The key was not accepted.", free);
  if (e instanceof sdk.RateLimitError) return new AgentProblem("busy", "Too many calls at the moment.", free);
  if (e instanceof sdk.APIConnectionError) return new AgentProblem("unavailable", `The model could not be reached${network(e)}.`);
  if (e instanceof sdk.APIError) return e.status < 500 ? new AgentProblem("refused_call", `The service answered ${e.status}.`, free) : new AgentProblem("unavailable", `The service answered ${e.status}.`);
  return new AgentProblem("unavailable", `The call failed (${e?.name ?? "unknown"}).`);
}
