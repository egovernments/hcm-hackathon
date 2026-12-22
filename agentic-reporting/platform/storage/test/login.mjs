// Signs a made-up person in the way a browser does: Keycloak's own form, then the page's callback. Returns a fetch that keeps the session.
import { execFileSync } from "node:child_process";
import { join } from "node:path"; import { IDENTITY, reach } from "./reach.mjs";
const identity = join(IDENTITY, "identity"), out = (...a) => execFileSync(identity, a, { encoding: "utf8" }).trim();
export const token = (user, tenant = "HCMDEMO") => out("token", tenant, user);
export async function login(base, user, tenant = "HCMDEMO") {
  const jar = {}, host = (u) => new URL(u).host;
  const go = async (u, o = {}) => {
    for (let n = 0; n < 8; n++) {
      const r = await reach(u, { ...o, redirect: "manual", headers: { ...o.headers, cookie: Object.entries(jar[host(u)] ?? {}).map(([k, v]) => `${k}=${v}`).join("; ") } });
      for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(";")[0].split(/=(.*)/s); (jar[host(u)] ??= {})[k] = v; }
      if (![301, 302, 303].includes(r.status)) return Object.assign(r, { at: u });
      u = new URL(r.headers.get("location"), u).href; o = {};
    }
    throw new Error("too many redirects");
  };
  const page = await (await go(`${base}/auth/login?tenant=${tenant}`)).text(), action = /action="([^"]+login-actions[^"]+)"/.exec(page)?.[1].replaceAll("&amp;", "&");
  if (!action) throw new Error("Keycloak did not show its sign-in form");
  const end = await go(action, { method: "POST", body: new URLSearchParams({ username: user, password: out("password", tenant, user) }) });
  if (host(end.at) !== host(base)) throw new Error("sign-in ended at " + end.at.split("?")[0]);
  return (path, o) => go(base + path, o?.json ? { method: "POST", headers: { "content-type": "application/json", origin: base, ...o.headers }, body: JSON.stringify(o.json) } : o);
}
