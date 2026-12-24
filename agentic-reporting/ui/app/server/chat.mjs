// Everything under /chat/, passed to the assistant (docs/CHAT-API.md). /chat/status -> /assistant/status, and so on.
// Answers are streamed as they come, never collected. Who is asking comes from access.mjs; rights are the assistant's to judge.
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { passOn } from "./access.mjs";
import { ours } from "./ours.mjs";

const ENGINE = process.env.CHAT ?? process.env.CHAT_URL ?? "http://127.0.0.1:8519";
const ID = "[\\w.-]{1,80}";
const ALLOWED = [["GET", "status"], ["POST", "chat"], ["POST", `proposals/${ID}/(accept|dismiss|undo)`], ["POST", `actions/${ID}/(confirm|cancel)`], ["POST", `conversations/${ID}/stop`], ["GET", `conversations/${ID}`], ["DELETE", `conversations/${ID}`]].map(([m, p]) => [m, new RegExp(`^${p}$`)]);
const KEEP = ["content-type", "content-disposition", "retry-after"], MAX = 3e6;
const json = (res, code, body) => { res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(body)); };
const DOWN = "The AI chat can't be reached just now. Everything else works.";

export async function chat(req, res, rest) {
  if (!ALLOWED.some(([m, p]) => m === req.method && p.test(rest))) return json(res, 404, { error: { code: "GONE", message: "There is nothing here.", retry: false } });
  const gone = new AbortController(); res.on("close", () => { if (!res.writableFinished) gone.abort(); });
  // A status is quick. An answer may take minutes, and only the person or the assistant ends it.
  const signal = rest === "status" ? AbortSignal.any([gone.signal, AbortSignal.timeout(6000)]) : gone.signal;
  try {
    const headers = passOn(req); for (const h of ["content-type", "accept"]) if (req.headers[h]) headers[h] = req.headers[h];
    let body; if (req.method === "POST") { const l = []; let n = 0; for await (const c of req) { n += c.length; if (n > MAX) return json(res, 413, { error: { code: "BAD_REQUEST", message: "That report is too large to send to the chat.", retry: false } }); l.push(c); } body = Buffer.concat(l); }
    const up = await ours(`${ENGINE}/assistant/${rest}`, { method: req.method, headers, body, signal });
    const h = { "cache-control": "no-store", "x-accel-buffering": "no" }; for (const k of KEEP) if (up.headers.get(k)) h[k] = up.headers.get(k);
    res.writeHead(up.status, h); res.flushHeaders();
    if (!up.body) return res.end();
    // The listener stays: if the person has just left, pipeline stops listening at once, and a later time-out would stop the whole server.
    const answer = Readable.fromWeb(up.body); answer.on("error", () => {});
    await pipeline(answer, res);
  } catch {
    if (gone.signal.aborted) return;
    // Cut off halfway: end the connection as broken, so the page can tell it from a finished answer.
    if (res.headersSent) return res.destroy();
    if (rest === "status") return json(res, 200, { on: false, code: "DOWN", message: DOWN });
    json(res, 502, { error: { code: "SERVICE_DOWN", message: DOWN, retry: true } });
  }
}
