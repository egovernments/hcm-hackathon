// The dashboard's AI helper: a Vite dev-server plugin that answers
// POST /ai/comment and /ai/dismiss by calling Claude, and GET /ai/status.
//
// It runs only under `npm run dev`, in Node. The key comes from
// FIELDWATCH_ANTHROPIC_API_KEY in .env.local (no VITE_ prefix), so it never
// reaches the browser or the built site; a built site has no /ai and skips
// the check. Calls are answered only for this computer, only from the
// dashboard's own pages, and are rate-limited and cached so a repeat click is
// not billed twice. Each call's token use and estimated cost is logged in the
// dev server's terminal.
//
// Comments are free text that can name people. With VITE_USE_MOCK=false they
// are real engine data, so the check stays off there unless
// FIELDWATCH_AI_REAL_COMMENTS=on: send them only once that is approved. The
// same switch covers the dismiss suggestions, which send counts only.

import { createHash } from "node:crypto";
import { FEATURES } from "./features.js";

// US$ per million tokens. Cache writes are taken as 1.25 x input.
const PRICES = {
  "claude-opus-5-5": { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
};

const MAX_BODY = 64 * 1024;
const PER_MINUTE = 20;
const CACHE_MS = 30 * 60 * 1000;
const CACHE_SIZE = 200;
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

export class AiFail extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new AiFail(413, "TOO_LARGE", "Too much data for one AI request."));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch {
        reject(new AiFail(400, "INVALID", "The request body is not JSON."));
      }
    });
    req.on("error", reject);
  });
}

/** Only this computer, only the dashboard's own pages. */
function guard(req) {
  if (!LOOPBACK.has(req.socket.remoteAddress)) throw new AiFail(403, "FORBIDDEN", "AI calls are answered only for this computer.");
  const site = req.headers["sec-fetch-site"];
  if (site && site !== "same-origin" && site !== "none") throw new AiFail(403, "FORBIDDEN", "AI calls are answered only for the dashboard's own pages.");
  const origin = req.headers.origin;
  if (origin) {
    let host = null;
    try {
      host = new URL(origin).host;
    } catch {
      /* fall through */
    }
    if (host !== req.headers.host) throw new AiFail(403, "FORBIDDEN", "AI calls are answered only for the dashboard's own pages.");
  }
}

function cost(model, usage) {
  const p = PRICES[model];
  if (!p || !usage) return null;
  const usd =
    (usage.input_tokens * p.input +
      (usage.cache_creation_input_tokens || 0) * p.cacheWrite +
      (usage.cache_read_input_tokens || 0) * p.cacheRead +
      usage.output_tokens * p.output) /
    1e6;
  return Math.round(usd * 1e5) / 1e5;
}

/** Why AI is off, or null when it is on. */
export function offReason(env) {
  if (!env.FIELDWATCH_ANTHROPIC_API_KEY) return "No FIELDWATCH_ANTHROPIC_API_KEY in .env.local.";
  if (env.FIELDWATCH_AI === "off") return "FIELDWATCH_AI=off in .env.local.";
  if (env.VITE_USE_MOCK === "false" && env.FIELDWATCH_AI_REAL_COMMENTS !== "on") {
    return "Claude is off for engine data: nothing is sent to an AI service until that is approved.";
  }
  return null;
}

export function fieldwatchAi(env, { client: testClient } = {}) {
  const key = env.FIELDWATCH_ANTHROPIC_API_KEY || "";
  const model = env.FIELDWATCH_AI_MODEL || "claude-opus-5-5";
  const off = offReason(env);
  const cache = new Map(); // hash -> { at, answer }
  const inFlight = new Map(); // hash -> promise
  const recent = []; // call times in the last minute
  let sdk = null; // { Anthropic, client }, loaded on the first call
  let spent = 0;

  async function claude() {
    if (!sdk) {
      const { default: Anthropic } = await import("@anthropic-ai/sdk");
      sdk = { Anthropic, client: testClient || new Anthropic({ apiKey: key, maxRetries: 2, timeout: 60_000 }) };
    }
    return sdk;
  }

  function apiFail(e, Anthropic, log) {
    if (e instanceof Anthropic.APIConnectionError) return new AiFail(503, "AI_UNAVAILABLE", "Cannot reach the Claude API from this computer. Check the internet connection.");
    if (!(e instanceof Anthropic.APIError)) return e;
    const detail = e.error?.error?.message || e.message;
    log.warn(`[fieldwatch-ai] Claude API ${e.status}: ${detail}`, { timestamp: true });
    if (e.status === 401) return new AiFail(503, "AI_UNAVAILABLE", "The Claude API key was refused. Check FIELDWATCH_ANTHROPIC_API_KEY in .env.local and restart npm run dev.");
    if (e.status === 403) return new AiFail(503, "AI_UNAVAILABLE", "This Claude API key may not use the model. Check the key's workspace.");
    if (e.status === 429) return new AiFail(429, "AI_BUSY", "Claude's rate limit was reached. Try again in a minute.");
    if (e.status === 400) return new AiFail(502, "AI_REJECTED", `The Claude API rejected the request: ${detail}`);
    return new AiFail(503, "AI_UNAVAILABLE", "Claude is not answering right now. Try again shortly.");
  }

  async function run(name, feature, input, log) {
    const { Anthropic, client } = await claude();
    let msg;
    try {
      msg = await client.beta.messages.create({
        model,
        max_tokens: feature.maxTokens,
        // If Claude declines on a safety classifier, the API reruns the
        // request on a suitable model inside the same call.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "low", format: { type: "json_schema", schema: feature.schema(input) } },
        system: [{ type: "text", text: feature.system(input), cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: feature.user(input) }],
      });
    } catch (e) {
      throw apiFail(e, Anthropic, log);
    }
    const usd = cost(model, msg.usage);
    spent += usd || 0;
    const u = msg.usage;
    log.info(
      `[fieldwatch-ai] ${name}: ${u.input_tokens + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0)} in, ${u.output_tokens} out, ${msg.stop_reason}` +
        `${usd === null ? "" : `, about $${usd.toFixed(4)} (this run $${spent.toFixed(4)})`}`,
      { timestamp: true },
    );
    if (msg.stop_reason === "refusal") throw new AiFail(422, "AI_DECLINED", "Claude declined to answer this one.");
    if (msg.stop_reason === "max_tokens") throw new AiFail(502, "AI_CUT_OFF", "Claude's answer was cut off. Try again.");
    const block = msg.content.find((b) => b.type === "text");
    let answer;
    try {
      answer = JSON.parse(block?.text ?? "");
    } catch {
      throw new AiFail(502, "AI_BAD_ANSWER", "Claude's answer could not be read. Try again.");
    }
    return { ...feature.check(answer, input), meta: { model: msg.model, cost_usd: usd, cached: false } };
  }

  async function handle(req, res, log) {
    guard(req);
    const path = (req.url || "/").split("?")[0];
    if (req.method === "GET" && path === "/status") {
      send(res, 200, off ? { enabled: false, reason: off } : { enabled: true, model, features: Object.keys(FEATURES) });
      return;
    }
    const name = path.slice(1);
    const feature = Object.hasOwn(FEATURES, name) ? FEATURES[name] : null;
    if (req.method !== "POST" || !feature) throw new AiFail(404, "NOT_FOUND", "No such AI call.");
    if (req.headers["x-fieldwatch-ai"] !== "1" || !String(req.headers["content-type"] || "").includes("application/json")) {
      throw new AiFail(403, "FORBIDDEN", "AI calls are answered only for the dashboard's own pages.");
    }
    if (off) throw new AiFail(503, "AI_OFF", off);

    const body = await readBody(req);
    let input;
    try {
      input = feature.input(body && typeof body === "object" ? body : {});
    } catch (e) {
      throw new AiFail(e.status || 422, e.code || "INVALID", e.message);
    }

    // The same facts within 30 minutes: reuse the answer.
    const hash = createHash("sha256").update(`${model}\n${name}\n${JSON.stringify(input)}`).digest("hex");
    const hit = cache.get(hash);
    if (hit && Date.now() - hit.at < CACHE_MS) {
      send(res, 200, { ...hit.answer, meta: { ...hit.answer.meta, cost_usd: 0, cached: true } });
      return;
    }
    if (!inFlight.has(hash)) {
      const now = Date.now();
      while (recent.length && now - recent[0] > 60_000) recent.shift();
      if (recent.length >= PER_MINUTE) throw new AiFail(429, "AI_BUSY", `At most ${PER_MINUTE} AI requests a minute. Try again shortly.`);
      recent.push(now);
      const p = run(name, feature, input, log).finally(() => inFlight.delete(hash));
      inFlight.set(hash, p);
    }
    const answer = await inFlight.get(hash);
    cache.set(hash, { at: Date.now(), answer });
    while (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value);
    send(res, 200, answer);
  }

  return {
    name: "fieldwatch-ai",
    apply: "serve",
    handle, // for tests
    configureServer(server) {
      const log = server.config.logger;
      log.info(
        off
          ? `[fieldwatch-ai] Off: ${off}`
          : `[fieldwatch-ai] Comment check and dismiss suggestions on (${model}). Each call is billed to the key in .env.local and logged here.`,
      );
      server.middlewares.use("/ai", (req, res) => {
        handle(req, res, log).catch((e) => {
          if (e instanceof AiFail) {
            send(res, e.status, { code: e.code, message: e.message });
            return;
          }
          log.error(`[fieldwatch-ai] ${e?.message || e}`, { timestamp: true });
          send(res, 500, { code: "AI_ERROR", message: "The AI helper failed. See the dev server's terminal." });
        });
      });
    },
  };
}
