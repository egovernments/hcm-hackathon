// Signs in to Superset through Keycloak, over plain HTTP, step by step as a browser does. Passwords are read when needed and never kept or printed.
import { execFile } from "node:child_process"; import { join } from "node:path"; import { promisify } from "node:util"; import { ROOT } from "../lib/policy.mjs";
import { readFileSync } from "node:fs"; import { ask } from "./door.mjs";
const run = promisify(execFile), plain = (s) => s.replaceAll("&amp;", "&");
/** -> { call, text } like session() in tool-superset.mjs, or { refused } when the sign-in is turned away. `call.jar` is for tests that change a cookie. */
export async function keycloakSession({ url, tenant, user }) {
  const home = url.replace(/\/+$/, ""), site = new URL(url).origin, jars = new Map(), jar = (u) => { const o = new URL(u).origin; if (!jars.has(o)) jars.set(o, new Map()); return jars.get(o); };
  const go = async (u, { method = "GET", headers = {}, body } = {}) => {
    const once = () => ask(u, { method, redirect: "manual", headers: { ...headers, cookie: [...jar(u)].map(([k, v]) => `${k}=${v}`).join("; ") }, body, signal: AbortSignal.timeout(90_000) });
    const r = await once().catch((e) => { if (e.cause?.code !== "ECONNRESET" && e.cause?.code !== "UND_ERR_SOCKET") throw e; return once(); });
    for (const c of r.headers.getSetCookie()) { const [k, ...v] = c.split(";")[0].split("="); /max-age=0|expires=thu, 01.jan.1970/i.test(c) ? jar(u).delete(k) : jar(u).set(k, v.join("=")); }
    return r;
  };
  const follow = async (u, o) => { for (let i = 0; i < 12; i++) { const r = await go(u, o), to = r.headers.get("location"); if (r.status < 300 || r.status > 399 || !to) return { at: u, status: r.status, text: await r.text() }; await r.arrayBuffer(); u = new URL(to, u).href; o = undefined; } throw new Error("too many redirects while signing in"); };
  const page = await follow(`${home}/login/${tenant}`), form = /<form[^>]*id="kc-form-login"[^>]*action="([^"]+)"/.exec(page.text)?.[1] ?? /action="([^"]*login-actions\/authenticate[^"]*)"/.exec(page.text)?.[1];
  if (!form) throw new Error(`Keycloak's sign-in page didn't come (${page.status})`);
  const password = process.env.HCM_TRIAL_PASSWORDS ? JSON.parse(readFileSync(process.env.HCM_TRIAL_PASSWORDS, "utf8"))[user] : (await run(join(ROOT, "../identity/identity"), ["password", tenant, user], { timeout: 20_000 })).stdout.trim();
  if (!password) throw new Error(`no password for ${user}`);
  const end = await follow(plain(form), { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ username: user, password, credentialId: "" }) });
  if (new URL(end.at).origin !== site) throw new Error(`Keycloak kept ${tenant}.${user} on its own page (${end.status})`); // not a refusal by Superset, so not a pass
  const me = await go(`${home}/api/v1/me/`), who = me.status === 200 ? (await me.json()).result : null;
  if (!who?.username) return { refused: `${end.status} at ${new URL(end.at).pathname}`, text: end.text, landed: new URL(end.at).pathname };
  const csrf = (await (await go(`${home}/api/v1/security/csrf_token/`)).json()).result, head = { "content-type": "application/json", referer: home, "x-csrftoken": csrf ?? "" }, { "content-type": _, ...bare } = head; // Superset answers 400 to a JSON header without a body
  const call = async (path, { method = "GET", body, raw } = {}) => {
    const r = await go(home + path, { method, headers: body === undefined ? bare : head, body: body === undefined ? undefined : JSON.stringify(body) }), text = await r.text(); let json; try { json = JSON.parse(text); } catch { /* a page */ }
    if (raw) return { status: r.status, text, json };
    if (r.status >= 300) throw Object.assign(new Error(`Superset: ${method} ${path.split("?")[0]} gave ${r.status}: ${text.slice(0, 200)}`), { status: r.status }); return json;
  };
  return { call, username: who.username, jar: jar(home), go: (path, o = {}) => call(path, { method: o.method, body: o.body === undefined ? undefined : JSON.parse(o.body), raw: true }) };
}
