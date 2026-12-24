// Who is asking? The only place the server reads it. Today the browser simply says so (a simulation); with a real sign-in
// this checks the token and returns its claims, and nothing else has to change.
import { load } from "../../../platform/identity/lib/node/index.mjs";
import { createDoor } from "../../../platform/identity/lib/node/door.mjs";
import { saysWho, withoutWho } from "./ours.mjs";
import { opened } from "../../../platform/storage/lib/opened.mjs";
// Who is signed in with Keycloak. SIGN_IN=both keeps the menu of demo people for whoever isn't; SIGN_IN=token ends it.
const MODE = process.env.SIGN_IN ?? "both";
/** With SIGN_IN=token there are no demo people anywhere in this app. */
export const NO_DEMO = MODE === "token";
const PRIVATE = /^\/(lens|chat|superset|from-superset|dashboards|mine|read|r|share|studio|guide)(\/|$)/;
/** This app reads one programme's data, and its list of places, reports and files is that programme's. Someone signed in from another gets nothing of it, whatever they ask for by name or number. */
const TENANT = process.env.TENANT ?? "HCMDEMO";
const elsewhere = (req, res) => {
  if (!req.person || req.person.tenant === TENANT || !PRIVATE.test(new URL(req.url, "http://x").pathname)) return false;
  const text = "This app is not set up for your programme yet.", page = req.method === "GET" && /text\/html/.test(req.headers.accept ?? "");
  res.writeHead(403, { "content-type": page ? "text/plain; charset=utf-8" : "application/json", "cache-control": "no-store" }); res.end(page ? text : JSON.stringify({ code: "OTHER_PROGRAMME", error: text })); return true;
};
// Who opened what, for what only this server sees: reading pages, files, dashboards, unfinished work. Share notes reports, and each other service its own.
// Signed-in people only: the demo people are nobody. The same thing within ten minutes is one line; refusals always.
const write = opened(process.env.OPENED ?? new URL("../state/opened", import.meta.url).pathname, { quiet: 600_000 });
const THINGS = [[/^\/r\/([\w-]+)/, "reading page"], [/^\/export\/([\w-]*)/, "file"], [/^\/share\/reports\/([\w-]+)\/export/, "file"], [/^\/share\/(export)$/, "file"], [/^\/dashboards\/([\w-]*)/, "dashboards"], [/^\/mine\/([\w.]*)/, "unfinished work"], [/^\/(?:from-)?superset\/([\w-]*)/, "superset"], [/^\/read\/([\w-]*)/, "part of a reading page"]];
const note = (req, res) => { const p = req.url.split("?")[0]; let hit; for (const [x, what] of THINGS) if ((hit = x.exec(p))) { res.once("finish", () => { if (req.person) write(req.person.id, what, hit[1], res.statusCode === 401 || res.statusCode === 403 || res.statusCode === 404); }); return; } };
const client = load("app"), KNOWN = new Set(client.issuers.map((x) => x.tenant));
/** Sent here from Superset's own sign-in for one organisation: the address names it already, so nobody is asked for it again. Only one we know counts; otherwise the choice stays. */
const named = (req) => {
  if (req.method !== "GET" || !req.url.startsWith("/auth/login?")) return;
  const q = new URL(req.url, "http://x").searchParams, t = q.has("tenant") ? null : /^\/from-superset\/moved\?to=\/superset\/login\/([\w-]+)\/?(?:[?#]|$)/.exec(q.get("next") ?? "")?.[1];
  if (t && KNOWN.has(t)) req.url += "&tenant=" + t;
};
const signIn = createDoor({ client, baseUrl: process.env.PUBLIC ?? process.env.APP_URL ?? "http://127.0.0.1:8518", mode: MODE, private: PRIVATE });
/** Without a sign-in cookie nobody can be signed in; the two named here are this app's own and have nothing to do with it. Saying so plainly keeps a 401 out of every visitor's console; everything else goes to the sign-in. */
export const door = (req, res) => {
  note(req, res); named(req);
  // No demo people: what a browser says about who it is goes no further than this line, for every path. Only a sign-in counts.
  if (NO_DEMO) { req.url = withoutWho(req.url); for (const h of Object.keys(req.headers)) if (saysWho(h)) delete req.headers[h]; if (req.headers.cookie) req.headers.cookie = req.headers.cookie.split(/;\s*/).filter((c) => !c.startsWith("cr_as=")).join("; ") || undefined; if (req.headers.cookie === undefined) delete req.headers.cookie; }
  if (req.url === "/auth/me" && process.env.WRITER) res.setHeader("x-writer", process.env.WRITER); // the address of the report writer, for the link on Reports
  if (req.url === "/auth/me" && process.env.SETUP) res.setHeader("x-setup", process.env.SETUP); // the address of Report setup, for the link in the editor
  if (req.url === "/auth/me" && process.env.DASHBOARDS === "1") res.setHeader("x-dashboards", "1"); // the Dashboards page shows only where it works for people
  if (process.env.SHARED_ORIGIN === "1" && req.url === "/auth/me") res.setHeader("x-superset", "/superset"); // one address: a sign-out here ends Superset's too
  if (MODE === "token" && req.url === "/auth/me") res.setHeader("x-sign-in", "must"); // no menu of demo people here: the page goes to the sign-in
  if (req.method === "GET" && req.url === "/auth/me" && !(req.headers.cookie ?? "").split(/;\s*/).some((c) => c && !/^(cr_as|hack_bridge)=/.test(c)) && !req.headers.authorization) { res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }); res.end('{"person":null}'); return true; }
  return signIn(req, res).then((done) => done || elsewhere(req, res));
};
const NAMES = ["x-demo-role", "x-demo-person", "authorization"];
export const passOn = (req) => Object.fromEntries(NAMES.filter((h) => req.headers[h]).map((h) => [h, req.headers[h]]));
/** Partners never get the SQL, and neither does anyone who hasn't said who they are. A role in the address counts for nothing. */
export const maySeeSql = (req) => { const role = req.person?.roles[0] ?? req.headers["x-demo-role"]; return !!role && role !== "partner"; };
