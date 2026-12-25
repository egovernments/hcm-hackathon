// The small web server both pages use: JSON in and out, static files, refusals in plain words, an append-only log.
import { createServer } from "node:http";
import { appendFileSync, createReadStream, mkdirSync, statSync } from "node:fs";
import { dirname, extname, join, normalize } from "node:path";
import { Refused } from "./signin.mjs";
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".gz": "application/gzip" };
export const json = (res, status, body, headers = {}) => { const s = JSON.stringify(body); res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers }); res.end(s); };
export async function body(req, max = 200_000) {
  if (!/^application\/json\b/.test(req.headers["content-type"] ?? "")) throw new Refused(415, "Send JSON.");
  const parts = []; let n = 0;
  for await (const b of req) { if ((n += b.length) > max) throw new Refused(413, "That is too long."); parts.push(b); }
  try { return JSON.parse(Buffer.concat(parts).toString()); } catch { throw new Refused(400, "That is not valid JSON."); }
}
export function files(res, folders, path) {
  for (const [prefix, dir, cache] of folders) if (path.startsWith(prefix)) {
    const f = normalize(join(dir, decodeURIComponent(path.slice(prefix.length)) || "index.html"));
    if (!f.startsWith(normalize(dir))) break;
    let s; try { s = statSync(f); } catch { continue; }
    if (!s.isFile()) continue;
    res.writeHead(200, { "content-type": TYPES[extname(f)] ?? "application/octet-stream", "content-length": s.size, "cache-control": cache ?? "no-cache" });
    createReadStream(f).pipe(res); return true;
  }
  return false;
}
export const audit = (file) => { mkdirSync(dirname(file), { recursive: true, mode: 0o700 }); return (o) => appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), ...o }) + "\n", { mode: 0o600 }); };
// Somebody who opens an address directly (the sign-in's own steps, mostly) reads a sentence, not JSON.
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const sorry = (res, status, text) => { res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }); res.end(`<!doctype html><html lang="en" data-theme="digit"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>That did not work</title><link rel="stylesheet" href="/shared/tokens.css"><link rel="stylesheet" href="/shared/digit.css"><body class="dg-page"><main class="dg-main"><section class="dg-card"><h1 class="dg-h2">That did not work</h1><p>${esc(text)}</p></section></main>`); };
/** `origins`: other pages of ours that may call this with the person's cookie. */
export function serve({ port, host = process.env.HOST ?? "127.0.0.1", csp, handler, origins = [] }) {
  const self = `http://${host}:${port}`;
  const s = createServer(async (req, res) => {
    const url = new URL(req.url, self);
    res.setHeader("content-security-policy", csp); res.setHeader("x-content-type-options", "nosniff"); res.setHeader("referrer-policy", "no-referrer"); res.setHeader("x-frame-options", "DENY");
    const from = req.headers.origin, friend = origins.includes(from);
    if (origins.length) res.setHeader("vary", "origin");
    if (friend) { res.setHeader("access-control-allow-origin", from); res.setHeader("access-control-allow-credentials", "true"); }
    if (friend && req.method === "OPTIONS") { res.writeHead(204, { "access-control-allow-methods": "GET, POST", "access-control-allow-headers": "content-type", "access-control-max-age": "600" }); return res.end(); }
    try {
      // A browser always sends Origin on a POST. A page on another address may not act for somebody signed in here.
      if (!["GET", "HEAD"].includes(req.method) && from && from !== self && !friend) throw new Refused(403, "This request came from another page.");
      await handler(req, res, url);
    } catch (e) {
      const known = e instanceof Refused; if (!known) console.error(new Date().toISOString(), req.method, url.pathname, e);
      if (res.headersSent) return res.destroy();
      if (req.method === "GET" && /text\/html/.test(req.headers.accept ?? "")) return sorry(res, known ? e.status : 500, known ? e.message : "Something went wrong here. It has been logged.");
      json(res, known ? e.status : 500, { error: { code: e.code && known ? e.code : undefined, message: known ? e.message : "Something went wrong here. It has been logged." } });
    }
  });
  s.listen(port, host, () => console.log(`ready on ${self}`));
  return s;
}
