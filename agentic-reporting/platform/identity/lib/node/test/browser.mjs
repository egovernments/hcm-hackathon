// A tiny browser for tests: keeps cookies per host and port, follows redirects, fills in Keycloak's sign-in form.
import { execFileSync } from "node:child_process";
export const identity = (...a) => execFileSync(new URL("../../../identity", import.meta.url).pathname, a, { encoding: "utf8" }).trim();
export class Browser {
  jar = new Map();
  async go(url, init = {}, hops = 12) {
    const u = new URL(url), mine = this.jar.get(u.host) ?? new Map();
    this.jar.set(u.host, mine);
    const r = await fetch(u, { ...init, redirect: "manual", headers: { accept: "text/html", ...(mine.size ? { cookie: [...mine].map((c) => c.join("=")).join("; ") } : {}), ...init.headers } });
    for (const c of r.headers.getSetCookie()) { const [, k, v] = /^([^=]+)=([^;]*)/.exec(c); /max-age=0/i.test(c) ? mine.delete(k) : mine.set(k, v); }
    if (r.status >= 300 && r.status < 400 && hops) return this.go(new URL(r.headers.get("location"), u), {}, hops - 1);
    return { status: r.status, url: u.href, text: await r.text() };
  }
  async signIn(start, tenant, user, password = identity("password", tenant, user)) {
    const form = await this.go(start), action = /action="([^"]+)"/.exec(form.text)?.[1]?.replaceAll("&amp;", "&");
    if (!action) throw new Error(`No sign-in form at ${form.url}: ${form.status}`);
    return this.go(action, { method: "POST", body: new URLSearchParams({ username: user, password }) });
  }
}
