// Sign-in at the front of an app that already has a "pick a role" switch and passes headers on to other services.
//
//   const door = createDoor({ client: load("app"), baseUrl: "http://127.0.0.1:8518", private: /^\/(share|chat|r)\// });
//   if (await door(req, res)) return;        // first line of the app's request handler
//
// Signed in: req.person is set, the demo headers are removed and `authorization` holds the person's token, so whatever the app passes on is real.
// Not signed in: mode "both" leaves the role switch alone; mode "token" asks for a sign-in on every private path.
// A sign-in that has ended never turns into a demo role: pages go through Keycloak again, everything else gets 401.
import { createSignIn, SignInError } from "./index.mjs";

const DEMO = ["x-demo-role", "x-demo-person", "x-demo-name"];

export function createDoor({ client, baseUrl, private: guarded, mode = "both", ...options }) {
  if (!["both", "token"].includes(mode)) throw new Error(`The sign-in mode must be "both" or "token", not "${mode}"`);
  if (!(guarded instanceof RegExp) || guarded.global) throw new Error("Say which paths depend on who is asking");
  const signIn = createSignIn({ client, baseUrl, ...options }), base = new URL(baseUrl);
  const json = (res, status, code, message) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify({ error: { code, message, login: signIn.loginUrl() } })); return true; };

  return async function door(req, res) {
    const path = new URL(req.url, base).pathname;
    // Keycloak sends people back to one address only, and the cookie belongs to it. Someone who came by another name of this machine moves there first.
    if (path === "/auth/login" && req.headers.host !== base.host) { res.writeHead(302, { location: new URL(req.url, base).href, "cache-control": "no-store" }).end(); return true; }
    if (path.startsWith("/auth/")) return signIn.handle(req, res);
    if (!guarded.test(path)) return false;
    const page = req.method === "GET" && /text\/html/.test(req.headers.accept ?? "");
    try {
      const a = await signIn.access(req);
      if (a) { for (const h of DEMO) delete req.headers[h]; req.headers.authorization = `Bearer ${a.token}`; req.person = a.person; return false; }
    } catch (e) { if (!(e instanceof SignInError)) throw e;
      if (page && e.status === 503) { res.writeHead(503, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "retry-after": "10", "content-security-policy": "default-src 'none'" }).end(`<!doctype html><meta name="viewport" content="width=device-width"><title>Try again shortly</title><h1>Try again shortly</h1><p>Sign-in is not available right now.</p><p><a href="">Try again</a></p>`); return true; }
      return json(res, e.status, e.code, e.message); }
    if (mode === "both" && !signIn.hasCookie(req)) return false;
    if (page) { res.writeHead(302, { location: signIn.loginUrl(req.url), "cache-control": "no-store" }).end(); return true; }
    return json(res, 401, "SIGN_IN", "Your sign-in has ended. Sign in again.");
  };
}
