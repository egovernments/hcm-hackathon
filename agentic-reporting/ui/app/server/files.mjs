// Files, compressed once and kept in memory. Names with a hash may be kept for a year; everything else is checked each time (304).
import { promises as fs } from "node:fs"; import path from "node:path"; import { promisify } from "node:util"; import zlib from "node:zlib";
const br = promisify(zlib.brotliCompress), gz = promisify(zlib.gzip), Q = zlib.constants.BROTLI_PARAM_QUALITY;
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff", ".png": "image/png", ".ico": "image/x-icon" };
const kept = new Map(), squash = /^\.(html|js|css|json|svg)$/;
export const wants = (req) => { const a = String(req?.headers["accept-encoding"] ?? ""); return /\bbr\b/.test(a) ? "br" : /\bgzip\b/.test(a) ? "gzip" : ""; };
async function load(p) {
  const s = await fs.stat(p); if (!s.isFile()) throw new Error("not a file"); const tag = `"${s.size.toString(36)}-${s.mtimeMs.toString(36)}"`, was = kept.get(p); if (was?.tag === tag) return was;
  const raw = await fs.readFile(p), small = squash.test(path.extname(p)) && raw.length > 600, f = { tag, raw, br: null, gzip: null };
  if (small) f.ready = Promise.all([br(raw, { params: { [Q]: 11 } }), gz(raw, { level: 9 })]).then(([b, g]) => { f.br = b; f.gzip = g; });
  kept.set(p, f); return f;
}
/** What a page of the app may run: our own files and nothing written inside the page. Styles set on single elements stay allowed. Superset may be framed only from this same address. */
const POLICY = { "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; frame-src 'self'; form-action 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'self'", "x-content-type-options": "nosniff", "referrer-policy": "same-origin" };
export async function serve(req, res, base, rel, cache) {
  const p = path.resolve(base, "." + path.posix.normalize("/" + rel)); if (p !== base && !p.startsWith(base + path.sep)) return false;
  let f; try { f = await load(p); } catch { return false; }
  const head = { "content-type": types[path.extname(p)] ?? "application/octet-stream", "cache-control": cache ?? (rel.startsWith("assets/") ? "public, max-age=31536000, immutable" : "no-cache"), etag: f.tag, vary: "accept-encoding", ...(path.extname(p) === ".html" ? POLICY : {}) };
  if (req.headers["if-none-match"] === f.tag) { res.writeHead(304, head); res.end(); return true; }
  await f.ready; const how = wants(req), body = (how && f[how]) || f.raw; res.writeHead(200, { ...head, "content-length": body.length, ...(body === f.raw ? {} : { "content-encoding": how }) }); res.end(req.method === "HEAD" ? undefined : body); return true;
}
/** Compress everything at the start, so the first reader doesn't wait for it. */
export async function warm(base) { for (const n of await fs.readdir(base, { recursive: true }).catch(() => [])) { try { await (await load(path.join(base, n))).ready; } catch { /* a folder */ } } }
/** The same large answer for everyone: compressed hard, once per version. */
const big = new Map();
export async function packBig(req, name, version, text) { const how = wants(req); if (!how) return { b: text, h: {} }; const k = name + how; if (big.get(k)?.version !== version) { if (big.size > 40) big.delete(big.keys().next().value); big.set(k, { version, b: await (how === "br" ? br(text, { params: { [Q]: 10 } }) : gz(text, { level: 9 })) }); } return { b: big.get(k).b, h: { "content-encoding": how, vary: "accept-encoding" } }; }
/** Compresses an answer that is sent in one go. */
export const pack = (req, body) => { const how = wants(req); return !how || body.length < 1000 ? { b: body, h: {} } : { b: how === "br" ? zlib.brotliCompressSync(body, { params: { [Q]: 4 } }) : zlib.gzipSync(body), h: { "content-encoding": how, vary: "accept-encoding" } }; };
/** For an answer sent line by line: compressed, and each line still leaves at once. */
export const lines = (req, res, head) => { const how = wants(req); res.writeHead(200, { ...head, vary: "accept-encoding", ...(how ? { "content-encoding": how } : {}) }); if (!how) return res; const z = how === "br" ? zlib.createBrotliCompress({ params: { [Q]: 4 } }) : zlib.createGzip(); z.pipe(res); return { write: (t) => { z.write(t); z.flush(); }, end: () => z.end() }; };
