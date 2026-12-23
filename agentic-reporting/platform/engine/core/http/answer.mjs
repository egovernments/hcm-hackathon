// Reading a request and writing an answer. Nothing in here knows what the engine does.
export class HttpError extends Error { constructor(status, code, text, extra = {}) { super(text); this.name = "HttpError"; Object.assign(this, { status, code, extra }); } }
export const MAX_BODY = 16 * 1024;

const SAFE = {
  "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
};
export function send(res, status, body, headers = {}) {
  const raw = Buffer.isBuffer(body);
  res.writeHead(status, { ...SAFE, "content-type": raw ? "application/octet-stream" : "application/json; charset=utf-8", "cache-control": raw ? "no-cache" : "no-store", ...headers });
  res.end(raw ? body : JSON.stringify(body));
}
export const stream = (res) => { res.writeHead(200, { ...SAFE, "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" }); res.flushHeaders(); };

export async function readJson(req) {
  if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) throw new HttpError(415, "json", "Send JSON.");
  const tooBig = () => new HttpError(413, "too_long", "That is too long.");
  if (Number(req.headers["content-length"]) > MAX_BODY) throw tooBig();
  const parts = []; let size = 0;
  for await (const b of req) { size += b.length; if (size > MAX_BODY) throw tooBig(); parts.push(b); }
  let body; try { body = JSON.parse(Buffer.concat(parts).toString("utf8")); } catch { throw new HttpError(400, "json", "That isn't readable JSON."); }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "json", "Send a JSON object.");
  return body;
}
/** A change is only taken from our own pages. `hosts`: the names this engine answers to, so a foreign name that points here doesn't help. */
export function sameOrigin(req, hosts) {
  const host = String(req.headers.host ?? "").toLowerCase(), no = () => { throw new HttpError(403, "origin", "This change didn't come from the engine's own page."); };
  if (!hosts.has(host)) no();
  let from; try { from = new URL(req.headers.origin); } catch { no(); }
  if (from.host.toLowerCase() !== host || !["same-origin", undefined].includes(req.headers["sec-fetch-site"])) no();
}
export const cookie = (req, name) => String(req.headers.cookie ?? "").split(/; */).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);
