// The path /chat-log/: what the AI chat did, what it looked up and what it cost. For the national role, and only to read.
//   /chat-log/                 our page: every answer, opened to its look-ups and model calls
//   MORE names a file that may add further pages below this address, behind the same check. This page works without it.
// Who is asking is not decided here: the sign-in cookie of the reports app goes to the reports app, which asks Keycloak, and share says who that is.
// Whether a person is named follows the audit page too, by asking it. Every address below needs the national role; nothing here can write.
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { between, listed, opened, page, placesShown, readRecords, todayAgainst } from "./records.mjs";
import * as address from "./public/address.js";

const HERE = path.dirname(fileURLToPath(import.meta.url)), SHARED = path.join(HERE, "../../ui/shared"), AT = "/chat-log/";
const JS = "text/javascript", CSS = "text/css", HTML = "text/html";
const FILES = { "": ["public/index.html", HTML], "app.js": ["public/app.js", JS], "address.js": ["public/address.js", JS], "page.css": ["public/page.css", CSS] };
const COOKIE = /(?:^|;\s*)(hcm_app_443=[^;\s]+)/;
export const NOTES = {
  stored: "Questions and answers aren't stored, so they can't be shown here.",
  tests: "Includes our own test runs under the demo accounts.",
};
const csp = (styles) => `default-src 'none'; script-src 'self'; style-src 'self'; ${styles ? "style-src-attr 'unsafe-inline'; " : ""}font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

export function makeServer({ app, state, settings, more, from, now = () => new Date() }) {
  const added = more?.({ now });
  const send = (res, status, body, type = "application/json", extra = {}) => {
    res.writeHead(status, { "content-type": type === "font/woff2" ? type : `${type}; charset=utf-8`, "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "same-origin", vary: "Cookie", "content-security-policy": csp(extra.styles), ...extra.head });
    res.end(res.req.method === "HEAD" ? undefined : type === "application/json" ? JSON.stringify(body) : body);
  };
  const ask = async (cookie, what) => {
    const r = await fetch(`${app}${what}`, { headers: { cookie, accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(8000) });
    if (r.status === 401) return { status: 401 };
    if (!r.ok) { await r.body?.cancel(); return { status: r.status === 403 ? 403 : 503 }; }
    return { status: 200, body: await r.json() };
  };
  /** The person, or the status to refuse with. A demo role that a browser only claims has no signIn "token" and is nobody here. */
  async function who(req) {
    const cookie = COOKIE.exec(req.headers.cookie ?? "")?.[1]; if (!cookie) return { status: 401 };
    let r; try { r = await ask(cookie, "/share/me"); } catch { return { status: 503 }; }
    if (r.status !== 200) return r;
    const me = r.body?.me; if (me?.signIn?.by !== "token") return { status: 401 };
    return me.role === "national" && me.signIn.tenant ? { status: 200, me, cookie } : { status: 403 };
  }
  /**
   * Names as this person's audit page has them; whom it doesn't show is a number here. The chat knows people by account name, so the audit is asked by that.
   * An empty answer means only that the audit names nobody, not that nothing happened. `away`: the audit couldn't say at all, and the page tells the reader.
   */
  async function namesFor({ cookie, me }, users) {
    const all = [...new Set(users)].sort(), own = `${me.signIn.tenant}.${me.signIn.username}`; let away = false;
    const found = await Promise.all(all.map(async (u) => {
      if (u === own) return me.label;
      const r = await ask(cookie, `/share/audit?${new URLSearchParams({ person: u, limit: 1 })}`).catch(() => ({ status: 503 })); if (r.status === 503) away = true;
      return r.body?.entries?.[0]?.person?.label;
    }));
    const m = new Map(all.map((u, i) => [u, found[i] ?? `Person ${i + 1}`])); return Object.assign((u) => m.get(u) ?? "Someone", { away });
  }
  const WORDS = { 401: "Your sign-in has ended. Sign in again.", 403: "This page is for the national role.", 503: "The sign-in can't be checked at the moment. Try again shortly." };

  async function handle(req, res) {
    const url = new URL(req.url, "http://here"), q = url.searchParams;
    if (!["GET", "HEAD"].includes(req.method)) return send(res, 405, { error: "This page only shows. Nothing can be changed here." }, undefined, { head: { allow: "GET, HEAD" } });
    if (!url.pathname.startsWith(AT)) return send(res, 404, { error: "There is no such page." });
    const rest = url.pathname.slice(AT.length), w = await who(req);
    if (w.status !== 200) {
      const isPage = rest === "" || Boolean(added?.pages.includes(rest));
      if (w.status === 401 && isPage) return send(res, 302, "", HTML, { head: { location: `/auth/login?${new URLSearchParams({ next: AT + rest + (rest === "" ? address.write(address.read(url.search)) : "") })}` } });
      return isPage ? send(res, w.status, WORDS[w.status], "text/plain") : send(res, w.status, { error: WORDS[w.status] });
    }
    if (Object.hasOwn(FILES, rest)) return send(res, 200, readFileSync(path.join(HERE, FILES[rest][0])), FILES[rest][1]);
    if (rest === "tokens.css") return send(res, 200, readFileSync(path.join(SHARED, "tokens.css")), CSS);
    const font = /^fonts\/([a-z0-9-]+\.woff2)$/.exec(rest)?.[1];
    if (font && existsSync(path.join(SHARED, "fonts", font))) return send(res, 200, readFileSync(path.join(SHARED, "fonts", font)), "font/woff2");

    const read = () => readRecords(state, { tenant: w.me.signIn.tenant, from });
    const named = (events) => namesFor(w, events.map((x) => x.user)); // always everybody in the records, so "Person 2" is the same one in every list
    if (rest === "api/turns") {
      const { events, turns, spent } = read(), some = between(turns, q).filter((t) => !q.get("result") || t.result === q.get("result")), p = page(some, q), names = await named(events);
      return send(res, 200, { me: w.me.label, notes: { ...NOTES, ...(names.away ? { names: "Names can't be looked up at the moment, so people are numbered." } : {}) }, from, more: added?.link ?? null, today: todayAgainst(spent, settings, now()), total: { turns: some.length, usd: some.reduce((n, t) => n + t.usd, 0) }, turns: p.items.map((t) => ({ ...listed(t), person: names(t.user) })), page: p.page });
    }
    const one = /^api\/turns\/([\w-]{1,80})$/.exec(rest)?.[1];
    if (one) {
      const t = read().turns.find((x) => x.id === one); if (!t) return send(res, 404, { error: "There is no such answer." });
      // The campaign's own words, as the reports app gives them to this person: names of figures and splits, and which places there are.
      const c = t.looked.length ? await ask(w.cookie, "/guide/model").then((r) => r.body, () => null) : null, label = (l, k) => l?.find?.((x) => x.key === k)?.label ?? k, o = opened(t);
      const places = (l) => placesShown(l, c?.places).map((p) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k === "op" ? k : label(c?.dims, k), v])));
      return send(res, 200, { ...o, looked: o.looked.map((l) => ({ ...l, measure: label(c?.measures, l.measure), by: label(c?.dims, l.by), asked: places(l.asked), covers: places(l.covers), ...(l.filters ? { filters: l.filters.map((f) => ({ ...f, dimension: label(c?.dims, f.dimension) })) } : {}) })) });
    }
    const x = await added?.at(rest, q, { me: w.me, read, named }); if (x) return send(res, 200, x.body, x.type, { styles: x.styles });
    return send(res, 404, { error: "There is no such page." });
  }
  return http.createServer((req, res) => handle(req, res).catch((e) => { console.error("chat-log:", e.message); if (res.headersSent) return res.destroy(); send(res, 500, { error: "This page doesn't work at the moment." }); }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const e = process.env, host = "127.0.0.1", port = Number(e.PORT ?? 18650);
  for (const k of ["APP", "STATE", "FROM"]) if (!e[k]) throw new Error(`${k} is missing.`);
  makeServer({ app: e.APP, state: e.STATE, settings: e.CHAT_SETTINGS, more: e.MORE ? (await import(path.resolve(e.MORE))).default : undefined, from: e.FROM }).listen(port, host, () => console.log(`chat-log on http://${host}:${port}${AT}`));
}
