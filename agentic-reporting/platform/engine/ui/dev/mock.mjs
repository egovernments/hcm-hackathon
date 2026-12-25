// A stand-in for the engine, only for the pages: node ui/dev/mock.mjs [scene]. Answers as described in API.md, all in memory.
// Scenes: day (default), empty, unknown, crowd, stopped, parked, mail (emails go to the test inbox), calls (the same, and the call page rings; /dev/call?what=picked_up goes on with it). The address /dev/… plays with it: /dev/quiet cuts the streams, /dev/loud brings them back,
// /dev/expire ends every sign-in (/dev/forget without ending the streams), /dev/next?person=p_state says who signs in next, /dev/door?open=no shuts the account service (only with SIGN_IN=token),
// /dev/arrive?n=3 lets things happen, /dev/run begins a new run. Not part of the product.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { makeWorld } from "./world.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url)), PUBLIC = join(HERE, "../public"), SHARED = join(HERE, "../../../../ui/shared");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const HEADERS = { "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };

export function serve({ scene = "day", port = 18593, pace = 500, soonMs, signIn = "simulated" } = {}) {
  const token = signIn === "token"; let next = "p_district", door = true;
  const about = (p) => { const m = world.me(p); return token ? { ...m, person: { ...m.person, name: "Test Person" }, simulated: false, sign_out: "/auth/logout" } : { ...m, simulated: true }; };
  const world = makeWorld({ scene, pace, soonMs }), sessions = new Map(), open = new Set();
  let quiet = false;
  const send = (res, status, body, more = {}) => { res.writeHead(status, { ...HEADERS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...more }); res.end(JSON.stringify(body)); };
  const no = (res, status, code, text, more) => send(res, status, { error: { code, text }, ...more });

  async function file(res, root, path) {
    const full = normalize(join(root, path));
    if (!full.startsWith(root + sep)) return no(res, 404, "not_found", "Not found.");
    try { const data = await readFile(full); res.writeHead(200, { ...HEADERS, "Content-Type": TYPES[extname(full)] ?? "application/octet-stream", "Cache-Control": "no-cache" }); res.end(data); }
    catch (e) { if (e.code === "ENOENT" || e.code === "EISDIR") return no(res, 404, "not_found", "Not found."); throw e; }
  }
  async function body(req) {
    let text = "";
    for await (const part of req) { text += part; if (text.length > 16384) return null; }
    return JSON.parse(text || "{}");
  }
  function stream(req, res, url, who) {
    const after = req.headers["last-event-id"] ?? url.searchParams.get("after");
    res.writeHead(200, { ...HEADERS, "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
    const write = (type, data, id) => { if (!quiet) res.write(`${id ? `id: ${id}\n` : ""}event: ${type}\ndata: ${JSON.stringify(data)}\n\n`); };
    const from = world.since(after);
    if (!from) { write("reset", {}); return res.end(); }
    for (const e of from) write("log", e, world.cursor(e.id));
    write("status", world.status(who));
    const off = world.listen((e) => { if (e) write("log", e, world.cursor(e.id)); write("status", world.status(who)); }), beat = setInterval(() => write("status", world.status(who)), 4000);
    open.add(res); req.on("close", () => { off(); clearInterval(beat); open.delete(res); });
  }

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://mock"), path = url.pathname;
      if (path.startsWith("/dev/")) {
        if (path === "/dev/quiet") { quiet = true; for (const r of open) r.destroy(); }
        if (path === "/dev/loud") quiet = false;
        if (path === "/dev/side") world.side();
        if (path === "/dev/unclear") world.unclear();
        if (path === "/dev/call") { const { what, ...data } = Object.fromEntries(url.searchParams); world.call(what, data); }
        if (path === "/dev/arrive") for (let i = 0; i < Number(url.searchParams.get("n") ?? 1); i++) world.arrive();
        if (path === "/dev/expire") { sessions.clear(); for (const r of open) r.end(); }
        if (path === "/dev/forget") sessions.clear();
        if (path === "/dev/next") next = url.searchParams.get("person");
        if (path === "/dev/door") door = url.searchParams.get("open") !== "no";
        if (path === "/dev/run") { world.newRun(); for (const r of open) r.destroy(); }
        return send(res, 200, { ok: true });
      }
      if (token && path.startsWith("/auth/")) {
        const id = randomUUID(), out = path === "/auth/logout"; if (out) sessions.clear(); else sessions.set(id, next);
        res.writeHead(302, { ...HEADERS, Location: "/", "Set-Cookie": `engine=${out ? "" : id}; HttpOnly; SameSite=Strict; Path=/` }); return res.end();
      }
      if (!path.startsWith("/api/")) { if (path === "/health") return send(res, 200, { ok: true, engine: "ui-mock", mode: world.mode }); return path.startsWith("/shared/") ? file(res, SHARED, decodeURIComponent(path.slice(8))) : file(res, PUBLIC, path === "/" ? "index.html" : decodeURIComponent(path.slice(1))); }
      if (quiet) return res.destroy();
      const cookie = /(?:^|; )engine=([\w-]+)/.exec(req.headers.cookie ?? "")?.[1], who = world.people.find((p) => p.id === sessions.get(cookie)), post = req.method === "POST";
      let input = {};
      if (post) {
        if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) return no(res, 403, "origin", "This came from another page.");
        input = await body(req); if (!input) return no(res, 413, "too_long", "The text is too long.");
      }
      if (path === "/api/people") return send(res, 200, token ? { simulated: false, people: [], sign_in: "/auth/login" } : { simulated: true, people: world.people });
      if (!door) return no(res, 503, "sign_in_unavailable", "The sign-in service can't be reached.");
      if (path === "/api/sign-in" && post && !token) {
        const p = world.people.find((x) => x.id === input.person); if (!p) return no(res, 404, "not_found", "This person doesn't exist.");
        const id = randomUUID(); sessions.set(id, p.id); return send(res, 200, about(p), { "Set-Cookie": `engine=${id}; HttpOnly; SameSite=Strict; Path=/` });
      }
      if (!who) return no(res, 401, "sign_in", token ? "Sign in first." : "Choose who you are first.");
      if (path === "/api/me" && token && who.id === "p_admin") return no(res, 403, "role", "This account has no role here."); // like an account without a role or an area
      if (path === "/api/me") return send(res, 200, about(who));
      if (!world.me(who).may.see) return no(res, 403, "role", "The live engine isn't open to your role.");
      if (path === "/api/stream") return stream(req, res, url, who);
      const [, , name, id, ...rest] = path.split("/").map(decodeURIComponent), answer = rest.length ? null : world.answer({ name, id, post, input, who, url });
      return answer ? send(res, answer.status, answer.body) : no(res, 404, "not_found", "This doesn't exist, or it is outside your area.");
    } catch (e) { console.error(e); if (!res.headersSent) no(res, 500, "error", "Something went wrong in the mock."); else res.end(); }
  });
  return new Promise((done, fail) => { server.on("error", fail); server.listen(port, "127.0.0.1", () => done({ world, port: server.address().port, close: () => { world.stop(); for (const r of open) r.destroy(); server.closeAllConnections(); return new Promise((ok) => server.close(ok)); } })); });
}
if (process.argv[1] === fileURLToPath(import.meta.url)) { const s = await serve({ scene: process.argv[2], port: Number(process.env.PORT ?? 18593), signIn: process.env.SIGN_IN }); console.log(`Mock engine: http://127.0.0.1:${s.port} (process ${process.pid})`); }
