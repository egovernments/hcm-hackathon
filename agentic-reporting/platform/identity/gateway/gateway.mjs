// A sign-in door for a tool that has none of its own (the SeaweedFS screen, a free SQL tool, ...).
// It signs people in with Keycloak, lets only the named roles through, and tells the tool who it is in headers.
// The tool must be reachable ONLY through this door: anyone who can reach it directly could write those headers themselves.
//
//   CLIENT=storage PUBLIC_URL=http://127.0.0.1:8523 UPSTREAM=http://127.0.0.1:9523 ROLES=admin,analyst node gateway.mjs
//   HEADERS='{"x-user":"id","x-team":"roles"}'   which header gets which of: id, username, tenant, name, email, roles, areas, campaigns, token
//   UPSTREAM_HEADERS_FILE=/path.json             fixed headers to add, such as a secret shared with the tool
import http from "node:http";
import { readFileSync } from "node:fs";
import { createSignIn, load, SignInError } from "../lib/node/index.mjs";

const need = (k) => process.env[k] || (console.error(`Set ${k}`), process.exit(2));
const base = new URL(need("PUBLIC_URL")), upstream = new URL(need("UPSTREAM")), roles = need("ROLES").split(","), client = need("CLIENT");
const headers = JSON.parse(process.env.HEADERS ?? '{"x-forwarded-user":"id","x-forwarded-groups":"roles"}');
const fixed = process.env.UPSTREAM_HEADERS_FILE ? JSON.parse(readFileSync(process.env.UPSTREAM_HEADERS_FILE, "utf8")) : {};
const signIn = createSignIn({ client: load(client), baseUrl: base.href });
const ours = new RegExp(`^(${[...Object.keys(headers), ...Object.keys(fixed)].join("|")})$`, "i");

async function pass(req) {
  const a = await signIn.access(req);
  if (!a) return null;
  // One known role, exactly as the access policy asks. Two roles or none means the sign-in must be fixed first.
  if (a.person.roles.length !== 1 || !roles.includes(a.person.roles[0])) throw new SignInError("ROLE_CANNOT", "Your role cannot open this tool.", 403);
  const out = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !ours.test(k.replace(/_/g, "-")) && !ours.test(k)));
  delete out.authorization;
  out.cookie = (req.headers.cookie ?? "").split(/; */).filter((c) => !c.startsWith("hcm_")).join("; ");
  if (!out.cookie) delete out.cookie;
  for (const [h, field] of Object.entries(headers)) { const v = field === "token" ? a.token : a.person[field]; out[h] = encodeURI(Array.isArray(v) ? v.join(",") : String(v ?? "")); }
  return { host: upstream.hostname, port: upstream.port, method: req.method, path: req.url, headers: { ...out, ...fixed, "x-forwarded-host": base.host, "x-forwarded-proto": base.protocol.slice(0, -1) } };
}
const say = (res, status, code, message) => res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify({ error: { code, message } }));

const server = http.createServer(async (req, res) => {
  try {
    if (req.url === "/healthz") return void res.end("ok");
    if (await signIn.handle(req, res)) return;
    const to = await pass(req);
    if (!to) return void (req.method === "GET" && /text\/html/.test(req.headers.accept ?? "") ? res.writeHead(302, { location: signIn.loginUrl(req.url) }).end() : say(res, 401, "SIGN_IN", "Sign in first."));
    const up = http.request(to, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on("error", () => (res.headersSent ? res.destroy() : say(res, 502, "TOOL_DOWN", "The tool behind this page is not answering.")));
    req.pipe(up);
  } catch (e) { if (e instanceof SignInError) say(res, e.status, e.code, e.message); else { console.error(e); say(res, 500, "FAILED", "Something went wrong."); } }
});
server.on("upgrade", async (req, socket, head) => {
  socket.on("error", () => socket.destroy());
  try {
    const to = await pass(req);
    if (!to) return void socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
    const up = http.request(to);
    up.on("upgrade", (r, s, h) => {
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(r.headers).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n`);
      if (h.length) socket.write(h); if (head.length) s.write(head);
      s.on("error", () => socket.destroy()); s.pipe(socket).pipe(s);
    });
    up.on("response", () => socket.destroy()); up.on("error", () => socket.destroy()); up.end();
  } catch { socket.end("HTTP/1.1 403 Forbidden\r\n\r\n"); }
});
server.listen(Number(process.env.PORT ?? base.port), process.env.BIND ?? base.hostname, () => console.log(`${client} door on ${base.href}`));
