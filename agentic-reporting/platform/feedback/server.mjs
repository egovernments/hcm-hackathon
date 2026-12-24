// The path /feedback/: our reports app in a frame with a layer for comments on top.
//   GET  /feedback/                       the page          GET  /feedback/api/comments        { me, notice, open, comments }
//   POST /feedback/api/comments           { text, spot }    POST /feedback/api/comments/<id>   { text } or { back: true }
// It asks nobody for data and holds no session: the frame is the app itself with the person's own sign-in.
// Who writes is the GitHub login in X-Feedback-Github. Our proxy writes that header fresh for everything that comes through the gate and empties it otherwise, so a browser can't set it.
// That holds only while nobody else reaches this port: with GATE=1 it listens on 127.0.0.1 and nowhere else. Limit: another program on this machine could reach it and name anybody.
// STAND_IN names somebody instead, for a copy in a closed network only; then the header counts for nothing.
import { readFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeStore, Refused } from "./store.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url)), SHARED = path.join(HERE, "../../ui/shared");
const FILES = { "": ["public/index.html", "text/html"], "app.js": ["public/app.js", "text/javascript"], "find.js": ["public/find.js", "text/javascript"], "address.js": ["public/address.js", "text/javascript"], "feedback.css": ["public/feedback.css", "text/css"] };
/** The frame's own sign-in passes through the sign-in's host without showing anything; the browser stops that unless the host is named here. Its form still can't stand in the frame, it refuses that itself. */
const csp = (signIn) => `default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; frame-src 'self'${signIn ? ` ${signIn}` : ""}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
const PLAIN = { "x-content-type-options": "nosniff", "referrer-policy": "same-origin", "cache-control": "no-store" };
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

export function makeServer({ store, origins, standIn, start = "/one/", old = "/", notice = "", signIn, under }) {
  if (signIn && !/^https:\/\/[a-z0-9.-]+$/.test(signIn)) throw new Error("SIGN_IN has to be one address, such as https://signin.example.org.");
  const HEAD = { ...PLAIN, "content-security-policy": csp(signIn) };
  if (standIn !== undefined && !LOGIN.test(standIn)) throw new Error("The stand-in name isn't a login.");
  if (!origins?.length) throw new Error("ORIGINS is missing: from which address comments may be written.");
  const who = (req) => { if (standIn) return standIn; const l = req.headers["x-feedback-github"]; return typeof l === "string" && LOGIN.test(l) ? l : null; };
  const send = (res, status, body, type = "application/json") => { const b = Buffer.isBuffer(body) ? body : Buffer.from(type === "application/json" ? JSON.stringify(body) : body); res.writeHead(status, { ...HEAD, "content-type": type.startsWith("text/") ? `${type}; charset=utf-8` : type, "content-length": b.length }); res.end(b); };
  const body = async (req) => { let n = 0; const all = []; for await (const c of req) { n += c.length; if (n > 16000) throw new Refused(413, "That is too long."); all.push(c); } try { return JSON.parse(Buffer.concat(all).toString("utf8")) ?? {}; } catch { throw new Refused(400, "That can't be read."); } };
  /** Another site can make a browser send something, but never with our own origin and this content type. */
  const ours = (req) => origins.includes(req.headers.origin) && [undefined, "same-origin"].includes(req.headers["sec-fetch-site"]) && /^application\/json\b/.test(req.headers["content-type"] ?? "");
  const shown = (c, me) => ({ ...c, mine: c.by === me });

  async function handle(req, res) {
    const url = new URL(req.url, "http://here");
    if (url.pathname === "/feedback") { res.writeHead(308, { ...HEAD, location: "/feedback/" }); return res.end(); }
    if (!url.pathname.startsWith("/feedback/")) return under ? under(req, res) : send(res, 404, { error: "There is no such page." });
    const me = who(req), rest = url.pathname.slice("/feedback/".length); if (!me) return send(res, 403, { error: "This page is only reached through the GitHub step." });
    if (req.method === "GET") {
      const font = /^fonts\/([a-z0-9-]+\.woff2)$/.exec(rest);
      if (Object.hasOwn(FILES, rest)) return send(res, 200, readFileSync(path.join(HERE, FILES[rest][0])), FILES[rest][1]);
      if (rest === "tokens.css") return send(res, 200, readFileSync(path.join(SHARED, "tokens.css")), "text/css");
      if (font) { try { return send(res, 200, readFileSync(path.join(SHARED, "fonts", font[1])), "font/woff2"); } catch { return send(res, 404, { error: "There is no such font." }); } }
      if (rest === "api/comments") { const comments = store.list().map((c) => shown(c, me)); return send(res, 200, { me, notice, start, old, stand_in: Boolean(standIn), open: comments.filter((c) => ["new", "work"].includes(c.state)).length, comments }); }
      return send(res, 404, { error: "There is no such page." });
    }
    const one = /^api\/comments(?:\/(F\d{1,6}))?$/.exec(rest); if (req.method !== "POST" || !one) return send(res, 404, { error: "There is no such page." });
    if (!ours(req)) return send(res, 403, { error: "Comments can only be written on the feedback page itself." });
    const b = await body(req);
    if (!one[1]) return send(res, 201, shown(store.write(me, b.text, b.spot), me));
    if (b.back === true) { store.takeBack(one[1], me); return send(res, 200, { back: true }); }
    return send(res, 200, shown(store.change(one[1], me, b.text), me));
  }
  return http.createServer((req, res) => handle(req, res).catch((e) => { if (!(e instanceof Refused)) console.error("feedback:", e.message); if (res.headersSent) return res.destroy(); send(res, e instanceof Refused ? e.status : 500, { error: e instanceof Refused ? e.message : "That didn't work. Please try again." }); }));
}
/** For a copy only: everything else on this address comes from the app's own copy, so both have the same origin. */
export const passTo = (target) => { const t = new URL(target); return (req, res) => { const u = http.request({ host: t.hostname, port: t.port, path: req.url, method: req.method, headers: { ...req.headers, host: t.host, ...(req.headers.origin && { origin: t.origin }) } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); }); u.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end(); }); req.pipe(u); }; };

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const e = process.env, standIn = e.STAND_IN || undefined, host = e.HOST ?? "127.0.0.1", port = Number(e.PORT ?? 18640);
  if ((e.GATE === "1") === Boolean(standIn)) throw new Error("Either GATE=1 behind our proxy or STAND_IN=<name> for a copy, exactly one of them.");
  if (!standIn && host !== "127.0.0.1") throw new Error("Behind the gate it only listens on 127.0.0.1.");
  if (!e.STATE) throw new Error("STATE is missing: the folder of the list, outside the release, so that a new release keeps it.");
  makeServer({ store: makeStore(e.STATE), origins: (e.ORIGINS ?? "").split(",").filter(Boolean), standIn, start: e.START, old: e.OLD, notice: e.NOTICE, signIn: e.SIGN_IN || undefined, under: standIn && e.APP_COPY ? passTo(e.APP_COPY) : undefined })
    .listen(port, host, () => console.log(`feedback on http://${host}:${port}/feedback/`));
}
