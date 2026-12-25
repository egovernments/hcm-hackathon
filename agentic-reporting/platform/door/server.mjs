// The front door: one sign-in, a home page with only the tools this person may open, and the proxy's yes or no for tools without a sign-in of their own.
// It listens on 127.0.0.1 only; a proxy in front of it is the one that people reach. It decides nothing itself: platform/access does.
import http from "node:http";
import { createSignIn, load, SignInError } from "../identity/lib/node/index.mjs";
import { join } from "node:path";
import { person, policy, Refused } from "../storage/lib/signin.mjs";
import { opened } from "../storage/lib/opened.mjs";
import { address, may, tools } from "./lib/tools.mjs";
import { home, message, signedOut } from "./lib/pages.mjs";

const PUBLIC = new URL(process.env.PUBLIC_URL ?? process.env.HOME_URL ?? "http://127.0.0.1:8500"); // the one setting for the address people use. Keycloak must know <it>/auth/callback
const HOME = process.env.HOME_PATH ?? "/agentic-reporting/home", PORT = Number(process.env.PORT ?? 8551);
const note = opened(process.env.LOG_DIR ?? join(import.meta.dirname, "state"), { quiet: 3600_000 }); // a tool asks for every request, so once an hour is enough
const signIn = createSignIn({ client: load("home"), baseUrl: PUBLIC.href });
const CSP = "default-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const html = (res, status, body) => res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": CSP, "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" }).end(body);
const json = (res, status, code, text) => res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify({ error: { code, message: text, login: `${PUBLIC.origin}/auth/login` } }));
const go = (res, to) => res.writeHead(302, { location: to, "cache-control": "no-store" }).end();
const wantsPage = (req, method) => method === "GET" && /text\/html/.test(req.headers.accept ?? "");
/** The browser's own sign-in, never a header: a token sent here means nothing. -> the person as the policy sees them, or null */
async function who(req) {
  const { authorization, ...headers } = req.headers, s = await signIn.access({ headers, method: "GET" });
  return s && { ...person(s.person), tenantCode: s.person.tenant };
}

/** Asked by the proxy for every request to a tool behind the door. 204 yes, 401 sign in, 403 no. */
async function check(req, res) {
  const id = req.headers["x-door-tool"], method = req.headers["x-door-method"] ?? "GET", tool = tools().find((t) => t.gate && t.host === id);
  if (!tool) return json(res, 403, "NO_TOOL", "The door does not know this tool.");
  const p = await who(req);
  if (!p) return json(res, 401, "SIGN_IN", "Sign in first.");
  if (!may(policy(), p, tool)) { note(p.id, "tool", id, true); return json(res, 403, "ROLE_CANNOT", "This tool is not open to you."); }
  // The cookie travels with requests that other pages make too, so a change or a live connection must come from the tool's own page.
  if ((!["GET", "HEAD", "OPTIONS"].includes(method) || req.headers["x-door-upgrade"]) && req.headers.origin !== new URL(address(tool, PUBLIC)).origin) { note(p.id, "tool", id, true); return json(res, 403, "OTHER_SITE", "This change came from another page."); }
  note(p.id, "tool", id);
  // The tool gets only the cookies named for it, never anybody's sign-in.
  const kept = (req.headers.cookie ?? "").split(/; */).filter((c) => (tool.cookies ?? []).includes(c.split("=")[0])).join("; ");
  res.writeHead(204, kept ? { "x-door-cookie": kept } : {}).end();
}

/** Where the proxy sends a request that `check` refused. */
async function refused(req, res) {
  const id = req.headers["x-door-tool"], uri = req.headers["x-door-uri"] ?? "/", page = wantsPage(req, req.headers["x-door-method"]), tool = tools().find((t) => t.host === id);
  const p = await who(req);
  if (!p) return page ? go(res, `${PUBLIC.origin}/auth/go?${new URLSearchParams({ tool: id, to: uri })}`) : json(res, 401, "SIGN_IN", "Your sign-in has ended. Sign in again.");
  if (!page) return json(res, 403, "NOT_OPEN", "This is not open to you.");
  html(res, 403, message({ title: `${tool?.name ?? "This tool"} is not open to you`, text: `You are signed in as ${p.name}, ${p.label}. The access policy doesn't open it to this role.`, person: p, base: PUBLIC.origin, home: HOME }));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, PUBLIC), path = url.pathname;
  try {
    if (path === "/health") { policy(); return void res.writeHead(200, { "content-type": "application/json" }).end('{"ok":true}'); }
    if (path === "/check") return await check(req, res);
    if (path === "/refused") return await refused(req, res);
    // The sign-in belongs to one address. Someone who came by another name of this machine moves there first.
    if (req.headers.host !== PUBLIC.host) return go(res, PUBLIC.origin + req.url);
    if (path === "/auth/go") {
      const tool = tools().find((t) => t.host === url.searchParams.get("tool") && t.gate), to = url.searchParams.get("to") ?? "/";
      if (!tool) return html(res, 404, message({ title: "There is no such tool", text: "The link may be old.", base: PUBLIC.origin, home: HOME }));
      if (!(await who(req))) return go(res, signIn.loginUrl(req.url));
      const there = address(tool, PUBLIC), at = new URL(there); // `to` is only ever a path on that tool
      try { const u = new URL(to, there); if (u.origin === at.origin) { at.pathname = u.pathname; at.search = u.search; } } catch { /* the tool's first page */ }
      return go(res, at.href);
    }
    if (path.startsWith("/auth/") && await signIn.handle(req, res)) return;
    if (req.method !== "GET" && req.method !== "HEAD") return json(res, 405, "METHOD", "This page can only be read.");
    if (path === "/") return (await signIn.access({ headers: { cookie: req.headers.cookie }, method: "GET" })) ? go(res, HOME) : html(res, 200, signedOut({ login: signIn.loginUrl(HOME) }));
    if (path !== HOME) return html(res, 404, message({ title: "There is no such page", text: "The link may be old.", base: PUBLIC.origin, home: HOME }));
    const p = await who(req);
    if (!p) return go(res, signIn.loginUrl(HOME));
    const open = tools().filter((t) => may(policy(), p, t)).map((t) => ({ ...t, href: address(t, PUBLIC, p.tenantCode) }));
    html(res, 200, home({ person: p, tools: open }));
  } catch (e) {
    if (!(e instanceof SignInError || e instanceof Refused)) console.error(e);
    const status = e.status ?? 500, text = e.status ? e.message : "Something went wrong. Try again shortly.";
    if (path === "/check") return json(res, [401, 403].includes(status) ? status : 500, e.code ?? "FAILED", text); // anything the proxy doesn't know means no
    if (!wantsPage(req, req.headers["x-door-method"] ?? req.method)) return json(res, status, e.code ?? "FAILED", text);
    html(res, status, message({ title: status === 403 ? "Your sign-in works, but nothing is open to you yet" : "The door can't check you right now", text, base: PUBLIC.origin, out: status === 403 }));
  }
});
server.listen(PORT, process.env.HOST ?? "127.0.0.1", () => console.log(`front door for ${PUBLIC.origin}${HOME} on port ${PORT}`));
