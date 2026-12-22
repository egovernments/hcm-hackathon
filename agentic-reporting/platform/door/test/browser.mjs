// A browser with cookies kept as browsers keep them: by host NAME and path, shared between ports. That is what "one sign-in" and the cookie questions depend on.
import { execFileSync } from "node:child_process";
import { join } from "node:path"; import { IDENTITY, reach } from "../../storage/test/reach.mjs";
const identity = join(IDENTITY, "identity");
export const password = (tenant, user) => execFileSync(identity, ["password", tenant, user], { encoding: "utf8" }).trim();
export class Browser {
  jar = new Map(); trail = []; forms = 0;
  cookiesFor(u) { const { hostname, pathname } = new URL(u); return [...this.jar.values()].filter((c) => c.host === hostname && (pathname + "/").startsWith(c.path.replace(/\/?$/, "/"))); }
  async go(u, o = {}) {
    this.trail = [];
    for (let n = 0; n < 15; n++) {
      this.trail.push(u);
      const cookie = this.cookiesFor(u).map((c) => `${c.name}=${c.value}`).join("; ");
      const r = await reach(u, { ...o, redirect: "manual", headers: { accept: "text/html", ...o.headers, ...(cookie ? { cookie } : {}) } });
      for (const c of r.headers.getSetCookie()) {
        const [pair, ...at] = c.split(/; */), [name, value] = pair.split(/=(.*)/s), get = (k) => at.find((x) => x.toLowerCase().startsWith(k + "="))?.split("=")[1];
        const path = get("path") ?? "/", host = new URL(u).hostname, key = `${host}|${path}|${name}`;
        if (get("max-age") === "0" || !value || new Date(get("expires") ?? 9e14) < new Date()) this.jar.delete(key); else this.jar.set(key, { name, value, path, host, from: u });
      }
      if (![301, 302, 303].includes(r.status) || o.stay) return { status: r.status, headers: r.headers, at: u, body: await r.text() };
      u = new URL(r.headers.get("location"), u).href; o = { stay: false };
    }
    throw new Error("too many redirects: " + u.split("?")[0]);
  }
  /** Opens a page; types the password only if Keycloak shows its form. `forms` counts how often that happened. */
  async open(u, user, tenant = "HCMDEMO") {
    let r = await this.go(u);
    if (/Choose your organisation/.test(r.body)) {
      const links = [...r.body.matchAll(/href="([^"]*login\?[^"]*)"/g)].map((m) => m[1].replaceAll("&amp;", "&").replaceAll("&#38;", "&"));
      r = await this.go(new URL(links.find((h) => h.includes(`tenant=${tenant}`)), r.at).href);
    }
    const action = /action="([^"]+login-actions[^"]+)"/.exec(r.body)?.[1].replaceAll("&amp;", "&");
    if (!action) return r;
    this.forms++;
    return this.go(action, { method: "POST", body: new URLSearchParams({ username: user, password: password(tenant, user) }), headers: { "content-type": "application/x-www-form-urlencoded" } });
  }
}
