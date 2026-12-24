// The real model. The only file that knows Anthropic's SDK, loaded only when the real model is switched on.
// The key comes from the environment and is never logged or passed on. The calls go to LiteLLM (ENGINE_MODEL_URL), which holds the
// budget for the day, or straight to Anthropic, where our own record of costs does (spend.mjs).
import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import { AgentProblem } from "./problem.mjs";
import { price } from "./spend.mjs";

export const MODEL = "claude-sonnet-5-6";
/** 5.5 only through LiteLLM, until it offers 5.6. Same price. */
export const THROUGH_LITELLM = [MODEL, "claude-sonnet-5-5"];

/** LiteLLM's address and key, or null. The key has a name of its own, so that Anthropic's can never go there by mistake. */
export function litellm(env) {
  if (!env.ENGINE_MODEL_URL) return null;
  const url = URL.canParse(env.ENGINE_MODEL_URL) ? new URL(env.ENGINE_MODEL_URL) : null;
  if (!url || (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "127.0.0.1"))) throw new Error("ENGINE_MODEL_URL must begin with https://.");
  if (!env.ENGINE_MODEL_KEY) throw new Error("ENGINE_MODEL_URL needs ENGINE_MODEL_KEY.");
  return { baseURL: env.ENGINE_MODEL_URL, apiKey: env.ENGINE_MODEL_KEY, authToken: null };
}

export async function claude({ client, sdk, model = MODEL, through = null } = {}) {
  sdk ??= (await import("@anthropic-ai/sdk")).default;
  // Node gives each address of the service 250 ms and then drops it for the next one. That time also runs while this process waits for the
  // processor, so on a busy machine a good connection was thrown away for an address that refuses us (IPv6). Seen on 23 December 2026.
  setDefaultAutoSelectFamilyAttemptTimeout(2000);
  // No retries inside the SDK: each one could be billed, and every paid call must be reserved first.
  client ??= new sdk({ ...through, maxRetries: 0 });
  return {
    name: model, paid: true, budgetElsewhere: Boolean(through),
    /** thinking: left out, the model decides. The call desk turns it off where that is allowed (Haiku), because somebody is waiting on the phone. */
    async ask({ system, content, schema, maxTokens, signal, thinking }) {
      let r;
      try {
        r = await client.messages.create({ model, max_tokens: maxTokens, system, messages: [{ role: "user", content }], ...(thinking && { thinking }),
          output_config: { effort: "low", format: { type: "json_schema", schema } } }, { signal, maxRetries: 0 });
      } catch (e) { throw translated(e, sdk); }
      const use = { tokens_in: (r.usage.input_tokens ?? 0) + (r.usage.cache_read_input_tokens ?? 0) + (r.usage.cache_creation_input_tokens ?? 0), tokens_out: r.usage.output_tokens, usd: price(model, r.usage) };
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
  // LiteLLM says so in the error's type or words, under a status that has changed between its versions.
  if (e instanceof sdk.APIError && e.status < 500 && /budget/i.test(`${JSON.stringify(e.error ?? "")} ${e.message}`)) return new AgentProblem("budget", "Today's budget for the model is used up.", free);
  if (e instanceof sdk.AuthenticationError || e instanceof sdk.PermissionDeniedError) return new AgentProblem("key", "The key was not accepted.", free);
  if (e instanceof sdk.RateLimitError) return new AgentProblem("busy", "Too many calls at the moment.", free);
  if (e instanceof sdk.APIConnectionError) return new AgentProblem("unavailable", `The model could not be reached${network(e)}.`);
  if (e instanceof sdk.APIError) return e.status < 500 ? new AgentProblem("refused_call", `The service answered ${e.status}.`, free) : new AgentProblem("unavailable", `The model could not be reached (${e.status}).`);
  return new AgentProblem("unavailable", `The call failed (${e?.name ?? "unknown"}).`);
}
