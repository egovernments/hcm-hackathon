// The sign-in for an app that has a path of its own behind a public name, such as https://name/totals (BASE_PATH). The app itself sees addresses without that path.
// Only a sign-in counts here: there is no menu of demo people. The library at the root of a name is platform/identity/lib/node/door.mjs.
import { createSignIn, SignInError } from "../../../platform/identity/lib/node/index.mjs";

/** Where to after the sign-in: only an address of this app, with the part after "#", which says what is open there (a draft from Superset, a report being set up). */
export const nextIn = (next, home) => { let n; try { n = new URL(next ?? home, "http://x"); } catch { return home; } return n.host === "x" && n.pathname.startsWith(home) ? n.pathname + n.search + n.hash : home; };

export function doorUnder({ client, baseUrl, base, private: guarded }) {
  if (!/^\/[a-z][a-z-]*$/.test(base) || process.env.SIGN_IN !== "token") throw new Error("A path of its own needs a plain BASE_PATH and SIGN_IN=token");
  const signIn = createSignIn({ client, baseUrl, path: `${base}/auth`, ...(process.env.SIGN_IN_COOKIE ? { cookieName: process.env.SIGN_IN_COOKIE, home: `${base}/` } : {}) }), home = `${base}/`;
  const json = (res, status, code, message) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify({ error: { code, message, login: signIn.loginUrl(home) } })); return true; };
  return async function door(req, res) {
    const url = new URL(req.url, "http://x");
    if (url.pathname.startsWith("/auth/")) {
      // After the sign-in people come back to this app, never to whatever else lives at that name.
      if (url.pathname === "/auth/login") { url.searchParams.set("next", nextIn(url.searchParams.get("next"), home)); }
      req.url = base + url.pathname + url.search; return signIn.handle(req, res);
    }
    if (!guarded.test(url.pathname)) return false;
    const page = req.method === "GET" && /text\/html/.test(req.headers.accept ?? "");
    try { const a = await signIn.access(req); if (a) { req.headers.authorization = `Bearer ${a.token}`; req.person = a.person; return false; } }
    catch (e) { if (!(e instanceof SignInError)) throw e; if (page && e.status === 503) { res.writeHead(503, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "retry-after": "10" }).end("Sign-in is not available right now. Try again shortly."); return true; } return json(res, e.status, e.code, e.message); }
    if (page) { res.writeHead(302, { location: signIn.loginUrl(base + req.url), "cache-control": "no-store" }).end(); return true; }
    return json(res, 401, "SIGN_IN", "Your sign-in has ended. Sign in again.");
  };
}
