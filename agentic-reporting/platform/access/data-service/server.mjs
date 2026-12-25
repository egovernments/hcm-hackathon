// The campaign data service with the access policy on. Same data and same API as 8510, but it answers nobody it doesn't know.
//   caller -> this door (checks the Keycloak token, works out role and places from policy.yaml) -> a private lenspack per tenant
// The private servers listen on 127.0.0.1 only and accept nothing without a secret made at each start.
import { Kept, Servers, ask, changingWords, names, rightsKey, whole } from "./keep.mjs";
import { spawn } from "node:child_process";
import { createPublicKey, randomBytes, verify as checkSignature } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as tcp } from "node:net";
import { join } from "node:path";
import { createVerifier, trusted } from "../../identity/lib/node/index.mjs";
import { ROOT, claimsOf, loadPolicy, resolve } from "../lib/policy.mjs";
import { openedLog } from "../lib/opened.mjs";
import { dataStamp, openData, readerUrl } from "../lib/source.mjs";
import { parse, stringify } from "yaml";
import { definitions } from "./definitions.mjs";
import { claimsFor, makeLists } from "./lists.mjs";
import { LIST_ONLY, askAge, newWordsInAddress, readAskRules, splitsByListOnly, tellsOneVisit, ONE_VISIT, withNewWords } from "./ask-rules.mjs";
import { NO_HOUR, NO_UPTO, asksForAnHour, byHour, canShowHours, dataUpTo, visitMeasures } from "./hours.mjs";
import { LEVELS, limitsOf, outsideArea, sayLimits } from "./say.mjs";
import { PACK_FILE, headersFor, serve, sweep, writeLenspack } from "../lib/tool-lenspack.mjs";
import { withoutStatement } from "./statement.mjs";
import { turnHeader } from "./turn.mjs";
import { knownOf } from "./known.mjs"; import { askedLog, askedNow, lineOf, named, noting } from "./asked.mjs";

const ASKED = process.env.ASKED_DIR || null;
const PEOPLE = process.env.PEOPLE_FILE ?? join(ROOT, "state/people.json");
const HERE = import.meta.dirname, STATE = process.env.STATE_DIR ?? join(HERE, "../state/data-service"), LENSPACK = process.env.LENSPACK_DIR ?? join(ROOT, "../../lenspack"), CLI = join(LENSPACK, "packages/hosts/serve/dist/cli.js");
const file = JSON.parse(readFileSync(join(HERE, "config.json"), "utf8")), cfg = { ...file, host: process.env.HOST ?? file.host, port: Number(process.env.PORT ?? file.port), acting: { ...file.acting, ...(process.env.ACTING_KEYS ? { keys: JSON.parse(process.env.ACTING_KEYS) } : {}) }, services: process.env.SERVICE_KEYS ? JSON.parse(process.env.SERVICE_KEYS) : file.services, demoHeaders: process.env.DEMO_HEADERS ? process.env.DEMO_HEADERS === "yes" : file.demoHeaders === true };
class No extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }
const verify = createVerifier({ issuers: trusted(), audience: cfg.audiences });
const log = (x) => console.log(JSON.stringify({ at: new Date().toISOString(), ...x }));

// ---- The policy and the servers that hold it. A server is only used for the exact policy and code it was started with.
const CODE = ["lib/policy.mjs", "lib/compile.mjs", "lib/tool-lenspack.mjs", "lib/partner.mjs", "policy.schema.json"].map((f) => join(ROOT, f)), POLICY = join(ROOT, "policy.yaml"), PACK = PACK_FILE;
const age = (...f) => f.map((x) => statSync(x).mtimeMs).join(), born = age(...CODE), rulesAge = () => `${age(POLICY, PACK)},${askAge(PACK)}`;
let now = null, building = null, failed = null, stamp = null; // stamp: when the data was made. Asked every five seconds; if the database is away, the last one counts
let looking = null, away = false; // one look at a time: a database that is silent holds each one up
const look = () => looking ??= dataStamp().then((s) => { away = false; return (stamp = s); }, (e) => { away = true; throw e; }).finally(() => { looking = null; });
// It empties STATE when it starts. A second one, for a test, must have its own folder, or it would empty the running one's.
if (!process.env.STATE_DIR && (cfg.port !== file.port || cfg.host !== file.host)) { console.error("Set STATE_DIR to a folder of its own: this isn't the usual address."); process.exit(2); }
const freePort = () => new Promise((ok, no) => { const s = tcp().once("error", no).listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const stop = (set) => { set?.served?.drop().catch((e) => log({ what: "tables left behind", why: e.message })); for (const c of set?.children ?? []) c.kill("SIGTERM"); if (set?.dir) setTimeout(() => rmSync(set.dir, { recursive: true, force: true }), 3000); };
/** A board as this service can draw it: without the maps of homes and visits. */
const withoutHomes = (board, pack) => ({ ...board, ops: board.ops.filter((o) => { const q = (o.widget ?? o).query; return q?.kind !== "points" || pack.entities[q.entity]?.geo; }) });
async function build() {
  const rules = rulesAge(), data = await look(), P = loadPolicy(), dir = join(STATE, `${Date.now()}`), set = { rules, data, P, dir, base: {}, kept: new Kept(), limits: new Map(), askRules: readAskRules(PACK), children: [], secret: randomBytes(24).toString("base64url"), dead: false };
  try {
    { // Which places exist, so that a question about somewhere else can be told apart from a place with no records yet.
      const d = await openData(); try { const parts = Object.entries(d.columns).filter(([, c]) => c.some((x) => x.name === "tenantid") && c.some((x) => x.name === "state")).map(([t, c]) => `SELECT tenantid, ${LEVELS.map((l) => c.some((x) => x.name === l) ? `CAST("${l}" AS VARCHAR) AS "${l}"` : `NULL AS "${l}"`).join(", ")} FROM "${t}"`); set.columns = d.columns; set.places = await d.all(`SELECT DISTINCT * FROM (${parts.join(" UNION ALL ")})`); } finally { d.close(); }
    }
    set.served = await serve(P, Date.now()); mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const tenant of Object.keys(P.data.tenants)) {
      const d = join(dir, tenant.toLowerCase()), port = await freePort(); mkdirSync(d, { recursive: true, mode: 0o700 });
      const made = await writeLenspack(P, tenant, { dir: d, port, served: set.served }); (set.hide ??= {})[tenant] = Object.fromEntries(made.config.packs[0].access.map((r) => [r.match.role, new Set(r.hide ?? [])])); set.pack = made.pack; (set.packs ??= []).push(made.pack, made.partnerPack); set.visitMeasures = visitMeasures(made.pack, P.data.columns.visit_tables); set.changing = changingWords(made.pack, visitMeasures); set.noPins = new Set(Object.entries(parse(readFileSync(PACK, "utf8")).entities).filter(([k, e]) => e.geo && !made.pack.entities[k].geo).map(([k]) => k));
      for (const f of readdirSync(join(PACK, "../boards"))) writeFileSync(join(d, "boards", f), JSON.stringify(withoutHomes(JSON.parse(readFileSync(join(PACK, "../boards", f), "utf8")), made.pack)));
      // Several servers read the same files: one runs its questions one after another, so a slow one would hold up everybody.
      const ports = [port]; for (let n = 1; n < (cfg.servers?.[tenant] ?? 1); n++) ports.push(await freePort());
      const plain = readFileSync(join(d, "lenspack.yaml"), "utf8");
      await Promise.all(ports.map(async (at, n) => {
        const f = join(d, n ? `lenspack-${n}.yaml` : "lenspack.yaml");
        if (n) { const own = parse(plain); own.port = at; own.state = join(d, `state-${n}`); own.audit = join(d, `state-${n}/audit.jsonl`); mkdirSync(own.state, { recursive: true, mode: 0o700 }); writeFileSync(f, stringify(own), { mode: 0o600 }); }
        let said = ""; const own = noting(ASKED, P.data, readerUrl()), c = spawn(process.execPath, [...own.args, CLI, "serve", "--config", f], { stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env.PATH, HOME: process.env.HOME, LENSPACK_PROXY_SECRET: set.secret, HCM_SOURCE: readerUrl(), ...own.env } });
        for (const o of [c.stdout, c.stderr]) o.on("data", (x) => { said = (said + x).slice(-2000); });
        c.on("exit", () => { set.dead = true; }); set.children.push(c);
        let up = false; for (const end = Date.now() + 60_000; !up && c.exitCode === null && Date.now() < end;) { up = await fetch(`http://127.0.0.1:${at}/readyz`).then((r) => r.ok, () => false); if (!up) await new Promise((r) => setTimeout(r, 250)); }
        if (!up) throw new Error(`the data server for ${tenant} did not start: ${said.slice(-500)}`);
      // It must refuse a caller that doesn't come through this door.
      const open = await fetch(`http://127.0.0.1:${at}/api/campaign`, { headers: { "x-hcm-user": "x", "x-hcm-roles": "national", "x-hcm-tenant": tenant, "x-hcm-campaigns": "SMC 2026" } });
      if (open.status < 400) throw new Error(`the data server for ${tenant} answers without the secret`);
      }));
      set.base[tenant] = new Servers(ports);
    }
    set.known = await knownOf(set, LEVELS, P.data.splits.distributors.keys, ASKED && PACK, log);
    if (await look() !== data || rulesAge() !== rules) throw new Error("the data or the policy changed meanwhile");
    return set;
  } catch (e) { stop(set); throw e; }
}
/** Starts new servers when the policy or the data changed. New data: the old ones answer until the new are ready. New rules: nobody is answered until then. */
function refresh() {
  if (age(...CODE) !== born) { log({ what: "the access library changed: starting again" }); stop(now); process.exit(75); }
  if (building || (now && !now.dead && now.rules === rulesAge() && now.data === stamp)) return building;
  return building = build().then((s) => { const old = now; now = s; failed = null; log({ what: "ready", policy: s.P.id }); setTimeout(() => stop(old), 2000); }, (e) => { failed = e.message; log({ what: "could not start", why: e.message }); }).finally(() => { building = null; });
}
setInterval(async () => { await look().catch((e) => log({ what: "the database is away", why: e.message })); try { refresh(); } catch (e) { failed = e.message; } }, 5000);
function current() {
  let same = false; try { same = now && !now.dead && now.rules === rulesAge() && age(...CODE) === born; } catch { /* a file is gone: nobody gets in */ }
  if (!same) { try { refresh(); } catch { /* said in /healthz */ } throw new No(503, "NOT_READY", away && !now ? "The campaign data can't be reached right now. It comes back by itself; try again in half a minute." : "The access rules have just changed or can't be read, so nothing is shown right now. Try again in half a minute."); }
  return now;
}

// Who opened what. The dataset is the thing, not each question. Beside STATE, because STATE is emptied at every start.
/** One line for each request (asked.mjs). ASKED_DIR names the folder; without it nothing is written. The line never decides about an answer. */
const askedFiles = askedLog(ASKED);
const note = openedLog(process.env.OPENED_DIR ?? join(STATE, "../opened-data"));

// ---- Who is asking
const OURS = new Set([cfg.host, `::ffff:${cfg.host}`, "127.0.0.1", "::ffff:127.0.0.1"]);
/** A signed ticket of one of our own programs: the parts every kind has in common. */
function readTicket(ticket, req, typ) {
  const no = (why, code = "BAD_TICKET", status = 401) => { log({ what: "ticket refused", why }); return new No(status, code, "This ticket can't be used."); };
  if (!OURS.has(req.socket.remoteAddress)) throw no("not from our own servers");
  const part = ticket.split("."), read = (x) => JSON.parse(Buffer.from(x, "base64url").toString("utf8")); let h, c;
  try { if (part.length !== 3) throw 0; h = read(part[0]); c = read(part[1]); } catch { throw no("not a ticket"); }
  const key = (typ === "acting+jwt" ? cfg.acting.keys : cfg.services).find((k) => k.kid === h.kid && k.issuer === c.iss);
  if (!key || h.alg !== "EdDSA" || h.typ !== typ || h.crit) throw no("unknown key or kind");
  let good = false; try { good = checkSignature(null, Buffer.from(`${part[0]}.${part[1]}`), createPublicKey({ key: key.jwk, format: "jwk" }), Buffer.from(part[2], "base64url")); } catch { /* not good */ }
  if (!good) throw no("the signature is wrong");
  const t = Date.now() / 1000, whole = Number.isInteger;
  if (c.aud !== "campaign-data") throw no("meant for another service");
  if (!whole(c.iat) || !whole(c.exp) || c.exp - c.iat > 120 || c.exp <= c.iat || c.iat > t + 5) throw no("its times are wrong");
  if (c.exp < t) throw no("it has ended", "EXPIRED");
  return { c, key, no };
}
/** A program that isn't anybody: it gets the one thing its account names, and nothing else. */
async function service(ticket, req, url, set, known = () => {}) {
  const { c, key, no } = readTicket(ticket, req, "service+jwt");
  if (c.sub !== `service:${key.name}` || !key.tenants.includes(c.tenant) || !set.P.data.tenants[c.tenant]) throw no("it names another account or tenant", "NOT_ALLOWED", 403);
  known(key.name, c.tenant);
  if (key.may === "words") return words(req, url, set, c.tenant, key.name, no);
  if (key.may !== "places" || req.method !== "GET" || url.pathname !== "/api/campaign/places" || url.search) throw no(`${key.name} asked for ${url.pathname}`, "PLACES_ONLY", 403);
  log({ what: "places", by: key.name, tenant: c.tenant });
  const rows = set.P.data.tenants[c.tenant].rows, seen = new Map();
  for (const r of set.places) if (r.tenantid === rows) LEVELS.forEach((level, i) => { if (!r[level]) return; const above = LEVELS.slice(0, i).filter((l) => r[l]).map((l) => r[l]), k = [...above, r[level]].join("/"); if (i === 0 || r[LEVELS[i - 1]]) seen.set(`${level}:${k}`, { level, name: r[level], parent: above.join("/") || null }); });
  return { tenant: c.tenant, places: [...seen.values()].sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level) || `${a.parent}/${a.name}`.localeCompare(`${b.parent}/${b.name}`)) };
}
/** Descriptions for one of our programs, never a figure: the catalogue, whether a question makes sense, and what exists. */
async function words(req, url, set, tenant, name, no) {
  const keys = [...url.searchParams.keys()], only = (n) => keys.length === n.length && n.every((k) => keys.includes(k)), deny = () => no(`${name} asked for ${req.method} ${url.pathname}`, "WORDS_ONLY", 403);
  if (req.method !== "GET") throw deny();
  const say = async (claims, path, body) => { const as = headersFor(set.P, claims); if (!as) throw new Error("the account's own role gives nothing"); const r = await ask(set.base[tenant], { path, method: body ? "POST" : "GET", headers: { ...as, "x-hcm-gateway": set.secret, accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) }, body: body && JSON.stringify(body) }), t = await whole(r); if (r.statusCode !== 200) throw new Error(`the data server answered ${r.statusCode}`); return JSON.parse(t); };
  const state = set.places.find((p) => p.tenantid === set.P.data.tenants[tenant].rows && p.state)?.state, analyst = claimsFor(tenant, "analyst", state);
  if (url.pathname === "/api/campaign" && only([])) return say(analyst, "/api/campaign");
  if (url.pathname === "/api/campaign/explain" && only(["q"])) { newWordsInAddress(set.askRules, url); const why = refusedQuestion(set, parsed(url.searchParams.get("q")), true); if (why) return { ok: false, code: why.code }; const a = await say(analyst, `/api/campaign/explain${url.search}`); return { ok: a.ok === true, code: a.ok === true ? null : a.code ?? "NOT_POSSIBLE" }; }
  if (url.pathname === "/api/campaign/lists" && only([])) {
    set.lists ??= {}; set.lists[tenant] ??= makeLists({ P: set.P, tenant, dataVersion: new Date(Number(set.data)).toISOString(), catalogue: async (c) => (await say(c, "/api/campaign")).catalogue, asks: async (c, queries) => (await say(c, "/api/campaign/query", { queries })).results }).catch((e) => { delete set.lists[tenant]; throw e; });
    try { return await set.lists[tenant]; } catch (e) { log({ what: "no lists", why: e.message }); throw new No(503, "NO_LISTS", "The lists can't be made right now."); }
  }
  throw deny();
}
/** Work with nobody signed in: a short ticket from a service of ours, for one person. The format is in README.md here. */
function acting(ticket, req, P) {
  const { c, no } = readTicket(ticket, req, "acting+jwt");
  if (![c.sub, c.run, c.role, c.jti].every((x) => typeof x === "string" && x && x.length <= 200) || !Array.isArray(c.areas) || !Array.isArray(c.campaigns)) throw no("something is missing");
  // The ticket says what the service believes. What counts is Keycloak's own list, fetched by the timer: both must say the same.
  let list; try { list = JSON.parse(readFileSync(PEOPLE, "utf8")); } catch { list = null; }
  if (!list?.live || !(Date.now() - Date.parse(list.at) < cfg.acting.listMinutes * 60_000)) throw no("the list of people is too old", "LIST_TOO_OLD", 503);
  const p = list.people.find((x) => `${x.tenant}.${x.username}` === c.sub && x.tenant === c.tenant), same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
  if (!p) throw no(`${c.sub} is nobody, or was switched off`, "NOBODY", 403);
  if (!same(p.roles, [c.role]) || !same(p.areas, c.areas) || !same(p.campaigns, c.campaigns)) throw no(`${c.sub}: the rights in the ticket aren't the rights in Keycloak`, "RIGHTS_CHANGED", 403);
  log({ what: "acting", for: c.sub, by: c.iss, run: c.run, ticket: c.jti });
  return { how: "ticket", c: claimsOf(p, p.tenant), run: c.run, account: p.account };
}
async function claims(req, P) {
  const h = req.headers, ticket = /^Acting +(\S+)$/.exec(h.authorization ?? "")?.[1]; if (ticket) return acting(ticket, req, P);
  // Any Authorization header means "I am signed in". If it doesn't hold, that is the end of it: never a demo role instead.
  if (h.authorization !== undefined) {
    const t = /^Bearer +(\S+)$/i.exec(h.authorization)?.[1]; if (!t) throw new No(401, "NOT_A_TOKEN", "This is not a sign-in token.");
    let p; try { p = await verify(t); } catch (e) { throw new No(e.status ?? 401, e.code ?? "NOT_VALID", e.status ? e.message : "This sign-in could not be checked."); }
    return { how: "token", account: p.sub, c: { tenant: p.tenant, preferred_username: p.username, realm_access: { roles: p.roles }, areas: p.areas, campaigns: p.campaigns } };
  }
  const role = String(h["x-demo-role"] ?? "").trim(), name = String(h["x-demo-person"] ?? "").trim() || role;
  if (!role) throw new No(401, "WHO", "Say who is asking: send the person's sign-in token.");
  if (!cfg.demoHeaders) throw new No(401, "SIGN_IN", "Demo roles are switched off here. Sign in first.");
  if (!OURS.has(req.socket.remoteAddress)) throw new No(401, "SIGN_IN", "Demo roles are only taken from our own servers. Sign in first.");
  const tenant = Object.keys(P.data.tenants)[0], p = JSON.parse(readFileSync(join(ROOT, `../identity/tenants/${tenant}.json`), "utf8")).people.find((x) => x.username === name);
  if (!p || p.roles.length !== 1 || p.roles[0] !== role) throw new No(401, "UNKNOWN_PERSON", "That demo person does not exist in this role.");
  return { how: "demo", c: claimsOf(p, tenant) };
}
const send = (res, status, body, more = {}) => { res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", vary: "Authorization, X-Demo-Role, X-Demo-Person", "x-content-type-options": "nosniff", ...more }); res.end(JSON.stringify(body)); };
/** What may be asked. Nothing that names other users, saves, or belongs to an administrator. */
const ROUTE = /^\/api(?:\/(campaign|campaign_partner)(\/[\w.-]*){0,2})?\/?$/;

// Every community has one field worker, so a first login by community is one person's. It is only answered for wards and larger.
const LOGIN = "place_first_login", ONE = new Set(["facility", "community", "locality", "city"]);
const wordsIn = (x, out = new Set()) => { if (typeof x === "string") for (const y of x.match(/\w+/g) ?? []) out.add(y); else if (x && typeof x === "object") for (const [k, v] of Object.entries(x)) { wordsIn(k, out); wordsIn(v, out); } return out; };
function refuseOneLogin(P, questions) {
  for (const q of questions) {
    const w = wordsIn(q); if (!w.has(LOGIN)) continue;
    if (!["value", "breakdown"].includes(q?.kind) || [...ONE, ...P.data.splits.distributors.keys].some((k) => w.has(k))) throw new No(403, "LOGIN_NOT_PER_PERSON", "The first login is shown for wards and larger places only. For one community it would be one person's login.");
  }
}

const refusedQuestion = (set, x, hoursFine = false) => (splitsByListOnly(set.askRules, x) ? LIST_ONLY : tellsOneVisit(set.P.data.single_visits.shown_with_time, x) ? ONE_VISIT : asksForAnHour(set.visitMeasures, x) && !(hoursFine && canShowHours(x)) ? NO_HOUR : null);
const parsed = (s) => { try { return JSON.parse(s); } catch { return null; } };
async function body(req) {
  const got = []; let size = 0; for await (const x of req) { if ((size += x.length) > 1_000_000) throw new No(413, "TOO_BIG", "That is too much in one request."); got.push(x); }
  const b = parsed(Buffer.concat(got).toString("utf8")); if (!b || typeof b !== "object") throw new No(400, "NOT_JSON", "Send the questions as JSON."); return b;
}
// Who asks how much: the program says its name in X-App. It is only for counting, and opens nothing.
const counts = new Map();
const count = (req, who, n) => { const a = String(req.headers["x-app"] ?? "").slice(0, 40).replace(/[^\w.:-]/g, "") || `no name, ${String(req.headers["user-agent"] ?? "no program").slice(0, 40).replace(/[^\w./ -]/g, "")}`, k = `${a} | ${who}`; if (counts.size < 500 || counts.has(k)) { const x = counts.get(k) ?? { requests: 0, questions: 0 }; x.requests++; x.questions += n; counts.set(k, x); } };
setInterval(() => { if (counts.size) log({ what: "asked in the last minute", fromMemory: now ? `${now.kept.hits} of ${now.kept.asked}` : null, by: Object.fromEntries([...counts].sort((a, b) => b[1].questions - a[1].questions).slice(0, 12).map(([k, x]) => [k, `${x.requests} requests, ${x.questions} questions`])) }); counts.clear(); }, 60_000).unref();

createServer(async (req, res) => {
  let who = "nobody", how = null; const line = lineOf(req);
  try {
    const url = new URL(req.url, "http://x");
    if (url.pathname === "/healthz" || url.pathname === "/readyz") { let ok = true; try { current(); } catch { ok = false; } return send(res, ok || url.pathname === "/healthz" ? 200 : 503, { ok, demoHeaders: cfg.demoHeaders, ...(now ? { kept: { asked: now.kept.asked, fromMemory: now.kept.hits } } : {}), policy: now?.P.id ?? null, dataFrom: now ? new Date(Number(now.data)).toISOString() : null, ...(failed ? { why: "The last start failed. See the log." } : {}) }); }
    if (askedFiles) res.once("finish", () => { askedFiles.answered({ ...line, who, how }, res); });
    const set = current(), program = /^Service +(\S+)$/.exec(req.headers.authorization ?? "")?.[1];
    if (program) { who = "service"; how = "service"; line.self = true; const a = await service(program, req, url, set, (name, tenant) => { who = `service:${name}`; line.tenant = tenant; }); return send(res, 200, a); }
    const { how: h, c, run, account } = await claims(req, set.P); line.account = account ?? null; how = h; who = `${c.tenant}.${c.preferred_username}`;
    const seenAs = who, isFile = /\/export\/?$/.test(url.pathname); res.once("finish", () => { const n = res.statusCode, refused = [401, 403, 404, 405].includes(n); if (n < 300 || refused) note({ tenant: c.tenant, person: seenAs, what: isFile ? "export" : "open", things: [/campaign_partner/.test(url.pathname) ? "dataset:campaign_partner" : "dataset:campaign"], refused }); });
    const w = resolve(set.P, c); line.w = w; line.run = run ?? null; line.turn = turnHeader(req.headers)["x-turn"] ?? null; if (!w.ok) throw new No(403, w.code, w.text);
    const as = headersFor(set.P, c); if (!as || !set.base[w.tenant]) throw new No(403, "NO_NUMBERS", "This role sees no campaign numbers.");
    if (!ROUTE.test(url.pathname)) throw new No(404, "NOT_FOUND", "There is no such page.");
    if (!(req.method === "GET" || (req.method === "POST" && /^\/api\/\w+\/query\/?$/.test(url.pathname)))) throw new No(405, "READ_ONLY", "This service only answers questions. It saves nothing.");
    if (/^\/api\/campaign\/pack\/?$/.test(url.pathname)) {
      const d = definitions(set.P, w, set.pack, set.columns, set.hide[w.tenant][w.role]); if (!d) throw new No(403, "NO_DEFINITIONS", "Only people who may make a file for Superset can read the definitions.");
      log({ what: "definitions", who, how }); return send(res, 200, d);
    }
    // Partners have ready-made totals of their own, with the small counts left out. Callers needn't know.
    const path = w.version === "partner" ? url.pathname.replace(/^\/api\/campaign(?=\/|$)/, "/api/campaign_partner") : url.pathname;
    const rights = rightsKey(w.tenant, w.version, as, how === "ticket" ? "ticket" : "person", set.P.id, set.data), lim = rights && set.limits.has(rights) ? set.limits.get(rights) : limitsOf(w, set.places), asked = req.method === "POST" ? withNewWords(set.askRules, await body(req)) : null;
    if (rights) set.limits.set(rights, lim);
    line.area = lim?.label ?? null; askedNow(line, asked, url, set);
    count(req, who, Object.keys(asked?.queries ?? {}).length || 1);
    // Today's words before anything is asked or remembered. Then only the questions that split by a list-only key are refused, not their neighbours.
    newWordsInAddress(set.askRules, url); const shut = {}, open = asked?.queries;
    if (asked && open && typeof open === "object" && !Array.isArray(open)) { for (const [id, x] of Object.entries(open)) { const why = refusedQuestion(set, x, true); if (why) { shut[id] = why; delete open[id]; } }
      // Two kinds are put together here from questions by whole days: hours of visits, and how far the data goes.
      const own = Object.fromEntries(Object.entries(open).filter(([, x]) => x?.kind === "data_up_to" || (w.version !== "partner" && canShowHours(x) && asksForAnHour(set.visitMeasures, x)))), ids = Object.keys(own);
      if (ids.length > 40) throw new No(400, "TOO_MANY", "That is too many questions in one request.");
      if (ids.length) { refuseOneLogin(set.P, Object.values(own)); for (const id of ids) delete open[id];
        const asks = async (queries) => { const part = { ...(asked.now ? { now: asked.now } : {}), queries }, r = await ask(set.base[w.tenant], { path, method: "POST", headers: { ...as, ...turnHeader(req.headers), ...named(line), "x-hcm-gateway": set.secret, accept: "application/json", "content-type": "application/json" }, body: JSON.stringify(part) }), text = await whole(r); if (r.statusCode !== 200) throw new No(r.statusCode === 429 ? 429 : 502, "DATA_DOWN", "The data can't be reached right now."); line.fresh += Object.keys(queries).length; const a = JSON.parse(text); set.clock = a.now ?? set.clock; return sayLimits(a, part, lim, set.noPins).results; };
        const make = async (list) => ({ results: Object.fromEntries(await Promise.all(Object.entries(list).map(async ([id, x]) => [id, x.kind !== "data_up_to" ? await byHour(asks, set.P.data.single_visits.hour_says, x) : w.version === "partner" ? NO_UPTO : await dataUpTo(asks, LEVELS, x)]))) });
        const got = rights ? Object.fromEntries((await set.kept.answers(rights, `${path}#own`, asked.now ?? null, own, make)).out.map(([id, t]) => [id, JSON.parse(t)])) : (await make(own)).results; Object.assign(shut, got); }
      line.results = shut;
      if (Object.keys(shut).length && !Object.keys(open).length) return send(res, 200, { now: asked.now ? new Date(asked.now).toISOString() : set.clock ?? new Date().toISOString(), results: shut }); }
    else { const why = (asked ? [asked, ...(Array.isArray(open) ? open : [])] : [...url.searchParams.values()].map(parsed)).map((x) => refusedQuestion(set, x)).find(Boolean); if (why) throw new No(403, why.code, why.error); }
    refuseOneLogin(set.P, asked ? Object.values(asked.queries ?? { asked }) : [...url.searchParams.values()].map((x) => parsed(x) ?? x));
    const head = (h = {}) => ({ ...Object.fromEntries(["content-type", "content-disposition", "content-length", "retry-after"].filter((k) => h[k]).map((k) => [k, h[k]])), "cache-control": "no-store", vary: "Authorization, X-Demo-Role, X-Demo-Person", "x-content-type-options": "nosniff", "x-access": { demo: "demo role, not a sign-in", ticket: "on behalf of someone" }[how] ?? "signed in", ...(lim ? { "x-limited-to": encodeURIComponent(lim.label) } : {}), ...(lim && url.pathname.endsWith("/export") && outsideArea(lim, parsed(url.searchParams.get("q"))) ? { "x-reason": "OUTSIDE_AREA" } : {}) });
    const up = (b) => ask(set.base[w.tenant], { path: path + url.search, method: req.method, headers: { ...as, ...turnHeader(req.headers), ...named(line), "x-hcm-gateway": set.secret, accept: req.headers.accept ?? "*/*", ...(b ? { "content-type": "application/json" } : {}) }, body: b });
    try {
      // The usual shape: single questions, which can be kept. Anything else goes to the data server as it is.
      const q = asked?.queries, usual = rights && !url.search && q && typeof q === "object" && !Array.isArray(q) && Object.keys(asked).every((k) => k === "queries" || k === "now") && Object.keys(q).length > 0 && Object.keys(q).length <= 40;
      if (usual) {
        const got = await set.kept.answers(rights, path, asked.now ?? null, q, async (queries) => {
          line.fresh += Object.keys(queries).length; const part = { ...asked, queries }, r = await up(JSON.stringify(part)), text = await whole(r); if (r.statusCode !== 200) return { status: r.statusCode, head: r.headers, text };
          const a = JSON.parse(text); set.clock = a.now ?? set.clock; return sayLimits(a, part, lim, set.noPins);
        }, (x) => names(set.changing, x));
        if (got.other) { res.writeHead(got.other.status, head(got.other.head)); return void res.end(got.other.text); }
        line.results = { ...shut, ...Object.fromEntries(got.out) }; res.writeHead(200, head({ "content-type": "application/json; charset=utf-8" })); return void res.end(`{"now":${JSON.stringify(asked.now ? new Date(asked.now).toISOString() : set.clock)},"results":{${got.out.map(([id, t]) => `${JSON.stringify(id)}:${t}`).concat(Object.entries(shut).map(([id, x]) => `${JSON.stringify(id)}:${JSON.stringify(x)}`)).join(",")}}}`);
      }
      line.fresh++; const r = await up(asked ? JSON.stringify(asked) : undefined);
      if (r.statusCode === 200 && /\/explain\/?$/.test(url.pathname)) { const { "content-length": _, ...h } = head(r.headers), out = JSON.stringify(withoutStatement(set.P, w, JSON.parse(await whole(r)))); res.writeHead(200, h); return void res.end(out); }
      if (!asked || r.statusCode !== 200) { res.writeHead(r.statusCode, head(r.headers)); r.on("error", () => res.destroy()); res.on("close", () => r.destroy()); return void r.pipe(res); }
      const { "content-length": _, ...h } = head(r.headers), said = sayLimits(JSON.parse(await whole(r)), asked, lim, set.noPins), all = Object.keys(shut).length ? { ...said, results: { ...said.results, ...shut } } : said, out = JSON.stringify(all); line.results = all.results ?? {}; res.writeHead(200, h); res.end(out);
    } catch (e) { if (e instanceof No) throw e; log({ what: "data server", why: e.message }); if (res.headersSent) return void res.destroy(); throw new No(502, "DATA_DOWN", "The data can't be reached right now."); } // if an answer can't be read, it isn't passed on unmarked
  } catch (e) {
    const no = e instanceof No ? e : new No(500, "FAILED", "Something went wrong, so nothing is shown."); if (!(e instanceof No)) console.error(e);
    line.refused = no.code; log({ what: "refused", who, how, code: no.code }); send(res, no.status, { error: no.message, code: no.code }, no.status === 401 ? { "www-authenticate": "Bearer" } : no.status === 503 ? { "retry-after": "10" } : {});
  }
}).listen(cfg.port, cfg.host, () => { rmSync(STATE, { recursive: true, force: true }); sweep().catch((e) => log({ what: "not swept", why: e.message })).finally(refresh); log({ what: "listening", port: cfg.port, demoHeaders: cfg.demoHeaders }); });
for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => { stop(now); process.exit(0); });
