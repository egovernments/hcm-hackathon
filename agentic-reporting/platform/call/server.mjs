// "Call": a page like a phone call, and the server behind it. Settings come from the environment, see README.md. It has no rules and takes no decisions.
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HttpError, readJson, sameOrigin, send, stream } from "../engine/core/http/answer.mjs";
import { makeStatic } from "../engine/core/http/static.mjs";
import { masked } from "../engine/core/event.mjs";
import { makeCalls, origin } from "./lib/calls.mjs";
import { makeDepot } from "./lib/depot.mjs";
import { AWAY, makeDoor } from "./lib/door.mjs";
import { gateReady } from "./lib/gate.mjs";
import { openEar } from "./lib/ear-flux.mjs";
import { LANGUAGES, makeDeepgram } from "./lib/deepgram.mjs";
import { loadFixed } from "./lib/fixed.mjs";
import { makeStandIn } from "./lib/line-standin.mjs";
import { makeVoice } from "./lib/line-voice.mjs";
import { makeLimits } from "./lib/limits.mjs";
import { makePeople } from "./lib/people.mjs";
import { makeContext } from "./lib/context.mjs";
import { makeReports } from "./lib/reports.mjs";
import { makeRing } from "./lib/ring.mjs";
import { makeUnsent } from "./lib/unsent.mjs";
import { WebSocketServer } from "ws";

const env = process.env, at = (p) => fileURLToPath(new URL(p, import.meta.url));
const key = env.DEEPGRAM_API_KEY ?? null; delete env.DEEPGRAM_API_KEY; // from here on only the closure in deepgram.mjs has it
const modelKey = env.ANTHROPIC_API_KEY ?? null; delete env.ANTHROPIC_API_KEY; // the same, for lib/mind.mjs
const HOST = env.CALL_HOST ?? "127.0.0.1", PORT = Number(env.CALL_PORT ?? 18700), STATE = env.CALL_STATE ?? at("state");
if (HOST !== "127.0.0.1") throw new Error("CALL_HOST can only be 127.0.0.1. Put a proxy with https in front of it for others.");
const secret = [key, modelKey].filter(Boolean);
/** One line per event: times, lengths, results. Never words, tokens or addresses; as a last guard the key itself can't get through. */
const log = (what, more = {}) => { let l = JSON.stringify({ at: new Date().toISOString(), what, ...more }); for (const s of secret) l = l.replaceAll(s, "[key]"); console.log(l); };
if (!gateReady()) log("health_check_missing"); // then no word goes to the model, and the gentler advice comes in every call

const real = env.CALL_LINE === "voice"; if (real && !key) throw new Error("CALL_LINE=voice needs DEEPGRAM_API_KEY in the environment.");
const people = await makePeople({ mode: env.CALL_SIGN_IN, baseUrl: env.CALL_BASE_URL, open: (env.CALL_PUBLIC_HOSTS ?? "").split(",").filter((h) => h.trim()) }), personCookie = people.proof;
const language = env.CALL_LANGUAGE ?? "en", door = makeDoor({ engine: env.CALL_ENGINE ?? "http://127.0.0.1:18590", headers: people.headers, renews: people.mode === "token", mark: env.CALL_MARK ?? "text" });
const typed = makeStandIn({ perLetter: Number(env.CALL_PACE ?? 45) });
const deepgram = real ? makeDeepgram({ key, language, test: env.CALL_TEST_DEEPGRAM ?? null }) : null;
// The desk's voice and the one that takes over, with a comma between them. Each has its own folder of sentences made beforehand (speech/make.mjs).
const voices = (env.CALL_VOICES?.split(",") ?? LANGUAGES[language]?.voices ?? []).map((v) => v.trim()).filter(Boolean).map((name) => ({ name, speak: (text, o) => deepgram.speak(text, { ...o, voice: name }), fixed: loadFixed(env.CALL_FIXED ? join(env.CALL_FIXED, name) : at(`speech/${language}/${name}`), { voice: name, log }) }));
const voice = real ? makeVoice({ openEar: (o) => openEar({ listen: deepgram.listen, ...o }), voices, log }) : { ...typed, ready: true };
const wait = env.CALL_WAIT_MS ? { silence: Number(env.CALL_WAIT_MS), answer: Number(env.CALL_WAIT_MS), moment: 1500, brief: { answer: Number(env.CALL_WAIT_MS), buttons: Number(env.CALL_WAIT_MS) * 8, bye: 300 } } : undefined;
// The desk understands what callers want. CALL_MIND=on switches it on; without it every sentence is a report, as before.
if (!["on", "off"].includes(env.CALL_MIND ?? "off")) throw new Error("CALL_MIND is on or off."); const thinks = env.CALL_MIND === "on";
// Off and on again without a restart, so that nobody is signed out: while the file mind-off lies in the state folder, the fixed rules go on, also in a call that is under way.
const awake = () => thinks && !existsSync(join(STATE, "mind-off"));
const made = people.mode === "demo"; // made-up people have no token; the chat's copies know them by name
const reports = makeReports({ door, clean: masked }), context = makeContext({ door, reports, clean: masked }), figures = thinks && env.CALL_FIGURES ? (await import("./lib/figures.mjs")).makeFigures({ url: env.CALL_FIGURES, headers: made ? async (id) => ({ "x-demo-role": id.replace(/-\d+$/, ""), "x-demo-person": id === "supervisor-3" ? "supervisor-belozu" : id }) : people.headers }) : null;
const model = thinks ? (await import(env.CALL_TEST_MIND ?? "./lib/mind.mjs")).makeMind({ key: modelKey, ...(env.CALL_MIND_MODEL && { model: env.CALL_MIND_MODEL }), spendFile: env.CALL_MIND_SPEND ?? join(STATE, "mind-spend.jsonl"), dayUsd: Number(env.CALL_MIND_USD ?? 3), log: ({ what, ...more }) => log(what, more) }) : null;
/** The form the model fills in depends on which tools there are. It is made ready with the same ones as in a call; otherwise the first caller waits for it. */
const USUAL = { area: true };
/** One turn of one call. In a call to somebody there are no figures: they could be taken for what the report says. The tools ask as the person who is on the line, with their sign-in as it is now. */
const mind = model && (async (c, o) => { if (!awake()) throw Object.assign(new Error("off"), { code: "failed" }); const { incoming: item, cookie } = c, person = c.person.id; await Promise.race([c.learned, new Promise((r) => setTimeout(r, 400))]); return model.turn({ ...o, caller: { role: c.person.role_label, places: c.places?.length ? c.places : [c.place ?? c.person.place].filter(Boolean) }, campaign: c.campaign ?? null, known: c.known ?? null, tools: { warehouse: Boolean(c.depot), area: (_, x) => context.area({ person, cookie, item }, x), reports: (_, x) => (item ? reports.inCall({ cookie, item }, x) : reports.mine({ person, cookie }, x)), ...(!item && c.figures && { figures: { tool: c.figures, ask: (look, x) => figures.ask({ look, place: c.place ?? item?.place ?? c.person.place, proof: made ? person : cookie, ...x }) } }) } }); });
/** Fetched once when a call begins, and waited for only in the first turn, 0.4 s at most: the campaign and its day, what this person may see on record (lib/context.mjs), and which figures they may ask for. */
const learn = model && (async (c) => { c.learned = context.at({ person: c.person.id, cookie: c.cookie, item: c.incoming ?? null }).then(({ campaign, known }) => Object.assign(c, { campaign, known })); if (figures) c.figures = await figures.tool({ proof: made ? c.person.id : c.cookie }).catch(() => null); });
/** The model's forms with figures differ by person, and a new one is slow the first time. So they are made ready when the page opens, once in 12 hours for each person. */
const readied = new Map(), ready = model && ((person, cookie) => {
  if (!awake()) return; if (!figures) return void model.warm?.(USUAL)?.catch?.(() => {});
  if (Date.now() - (readied.get(person) ?? -Infinity) < 12 * 3600_000) return; readied.set(person, Date.now());
  void figures.tool({ proof: made ? person : cookie }).then((tool) => (tool ? model.warm?.({ ...USUAL, figures: { tool } }) : readied.delete(person)), () => readied.delete(person));
});
void model?.warm?.(USUAL)?.catch?.(() => {}); if (model && !model.ready()) log("mind_not_ready"); // no key, no record of costs or no money left: every sentence is a report
const reads = async (cookie) => (awake() ? "model" : door.reads(cookie)); // whose words does a model read?
const depot = makeDepot({ door });
const lim = makeLimits(env.CALL_MINUTES ?? STATE);
const calls = makeCalls({ door, unsent: makeUnsent(STATE, { log }), limits: lim, still: (proof) => people.still(proof), voice, typed, clean: masked, log, wait, mind, minded: awake, depot, learn, passed: reports.passed, ...(env.CALL_LOST_MS && { lostAfter: Number(env.CALL_LOST_MS) }), ...(env.CALL_RETRY_MS && { retryEvery: Number(env.CALL_RETRY_MS) }) });
const ring = makeRing({ door, busy: (who) => calls.inCall(who), log, ...(env.CALL_RING_MS && { every: Number(env.CALL_RING_MS), repeat: Number(env.CALL_RING_MS) * 10 }) });

const open = new Set((env.CALL_PUBLIC_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean)), hosts = new Set([`${HOST}:${PORT}`, `localhost:${PORT}`, `127.0.0.1:${PORT}`, ...open]);
const isOpen = (req) => open.has(String(req.headers.host ?? "").toLowerCase());
/** A change must come from our own page, and on a public name only over https. */
const ownPage = (req) => { sameOrigin(req, hosts); if (isOpen(req) && !String(req.headers.origin).startsWith("https://")) throw new HttpError(403, "origin", "This change didn't come from the call page."); };
const files = makeStatic({ pages: at("public"), shared: at("../../ui/shared") }), engineFiles = makeStatic({ pages: at("../engine/ui/public"), shared: at("../../ui/shared") });
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; worker-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
const PAGE = { "content-security-policy": CSP, "permissions-policy": "microphone=(self), camera=(), geolocation=()" };

const fail = (status, code, text) => { throw new HttpError(status, code, text); };
async function who(req) {
  const cookie = personCookie(req), r = await door.me(cookie);
  if (r.status === 200) return { cookie, ...r.json };
  if (r.away) fail(503, "sign_in_away", r.json.error.text);
  if (r.status === 401) fail(401, "sign_in", people.mode === "demo" ? "Choose who you are first." : "Your sign-in has ended. Sign in again.");
  fail(503, "engine", r.json?.error?.text ?? `${door.down} Nothing was received.`);
}
/** Names a sign-in without giving it away: the same in every answer to one browser and one person. */
const tag = (req) => { const p = personCookie(req); return p && createHash("sha256").update(`page:${p}`).digest("hex").slice(0, 16); };
/** Nobody's words go to an AI model before their page has said so. The page says with `told` that it did: "all" for everything said in the call, true only for reports once they are passed on; the model may have been switched on after it was opened. */
async function toldFirst(told, cookie) { if (awake() ? told !== "all" : told !== true && told !== "all" && await reads(cookie)) fail(409, "told", "An AI model may read your words now. Please load this page again, then go on."); }
async function answer(req, res) {
  const path = req.url.split("?")[0], { method } = req, [, , what, hold, rest] = path.split("/");
  if (path === "/health" && method === "GET") return send(res, 200, { name: "call-page", ok: true, health_check: gateReady(), simulated: people.mode === "demo", line: voice.kind, voice_ready: voice.ready });
  if (!hosts.has(String(req.headers.host ?? "").toLowerCase())) fail(421, "host", "This page isn't at this address.");
  if (path.startsWith("/auth/")) { if (await people.handle(req, res)) return; fail(404, "not_found", "There is nothing here."); }
  if (!path.startsWith("/api/")) {
    if (!["GET", "HEAD"].includes(method)) fail(405, "method", "That isn't possible here.");
    const head = res.writeHead.bind(res); res.writeHead = (status, h) => head(status, { ...h, ...PAGE });
    if (/^\/engine-ui\/js\/(dom|api)\.js$/.test(path)) return engineFiles(path.slice(10), res, method === "HEAD"); // the engine's own building blocks, not a copy
    return files(path, res, method === "HEAD");
  }
  if (method === "POST") ownPage(req); else if (method !== "GET") fail(405, "method", "That isn't possible here.");
  if (people.mode !== "demo" && ["/api/people", "/api/sign-in"].includes(path)) fail(404, "not_found", "Here people sign in with their own account.");
  if (path === "/api/people" && method === "GET") { const r = await door.ask("/api/people"); return r.status === 200 ? send(res, 200, r.json) : fail(503, "engine", door.down); }
  if (path === "/api/sign-in" && method === "POST") {
    const r = await door.ask("/api/sign-in", { body: { person: String((await readJson(req)).person).slice(0, 100) } });
    if (r.status !== 200 || !r.cookie) return send(res, r.status || 503, r.json ?? { error: { code: "engine", text: door.down } });
    return send(res, 200, r.json, { "set-cookie": isOpen(req) ? `${r.cookie}; Secure` : r.cookie });
  }
  if (path === "/api/desk" && method === "GET") {
    const cookie = personCookie(req), [mode, me, reading] = await Promise.all([door.mode(), door.me(cookie), cookie ? reads(cookie) : null]), l = limits(); if (me.away) fail(503, "sign_in_away", me.json.error.text);
    if (me.status === 200) ready?.(me.json.person.id, cookie);
    return send(res, 200, { sign_in: people.mode, session: me.status === 200 ? tag(req) : null, line: voice.kind, listening: real ? "Deepgram" : null, first_version: env.CALL_FIRST_VERSION === "1", ready: voice.ready !== false, ...l, reads: me.status === 200 ? reading : null, talks: awake(), engine: { mode, url: env.CALL_ENGINE_PUBLIC ?? null }, me: me.status === 200 ? me.json : null, waiting: me.status === 200 ? calls.waiting(me.json.person.id) : 0 });
  }
  // The page asks this every few seconds, so that an open tab doesn't show one person's words to the next.
  if (path === "/api/still" && method === "GET") { const s = await people.still(personCookie(req)); if (s === "unknown") fail(503, "sign_in_away", AWAY); return send(res, 200, { session: s === "yes" ? tag(req) : null }); }
  if (path === "/api/waiting" && method === "POST") { const b = await readJson(req), p = await who(req); await toldFirst(b.told, p.cookie); return send(res, 200, await calls.sendWaiting(p.person, p.cookie)); }
  if (path === "/api/calls" && method === "POST") {
    const b = await readJson(req), p = await who(req);
    if (b.about === "warehouse") { if (b.place && typeof b.place !== "string") fail(400, "form", "The place is a path."); await toldFirst(b.told, p.cookie); return send(res, 201, await calls.begin({ person: p.person, cookie: p.cookie, place: null, places: p.places, typing: b.typing === true, about: { place: b.place || null } })); }
    if (!p.may.capture) fail(403, "role", "Your role can't send reports.");
    const said = b.place === "" && p.places.length > 1; // the caller says the place
    if (!said && !p.places.includes(b.place)) fail(404, "place", "That isn't a place in your area.");
    await toldFirst(b.told, p.cookie);
    return send(res, 201, await calls.begin({ person: p.person, cookie: p.cookie, place: said ? null : b.place, places: p.places, typing: b.typing === true }));
  }
  if (path === "/api/warehouse" && method === "GET") { const p = await who(req); return send(res, 200, { warehouse: await depot.state(p.cookie) }); }
  if (path === "/api/ring" && method === "GET") { const cookie = personCookie(req), p = await who(req); if (res.destroyed) return; stream(res); return ring.follow(cookie, p.person.id, { write: (d) => res.write(d), end: () => res.end(), on: (e, f) => res.on(e, f) }, p.person.role); }
  if (path === "/api/ring/now" && method === "GET") { const cookie = personCookie(req), p = await who(req); if (res.destroyed) return; return ring.follow(cookie, p.person.id, once(req, res), p.person.role); }
  if (what === "ring" && hold && rest === undefined && method === "POST") { // the page of the person who is called
    const b = await readJson(req), p = await who(req), id = decodeURIComponent(hold), key = String(b.key ?? ""); if (!["picked_up", "declined"].includes(b.do) || !/^[\w-]{8,100}$/.test(key)) fail(400, "form", '"do" is picked_up or declined, with a key.');
    if (b.do === "picked_up" && calls.inCall(p.person.id)) fail(409, "in_call", "You are in a call. It rings again when you have hung up.");
    if (b.do === "picked_up" && awake()) await toldFirst(b.told, p.cookie); // here only our own model reads along, not the engine's
    const open = (await door.calls(p.cookie)).json, now = open?.calls?.find((c) => c.id === id), r = now ? await door.act(p.cookie, id, { do: b.do, key }) : { status: 404 }, gone = "This call is over, or somebody else has picked it up.";
    if (r.status !== 200) fail(r.status === 409 || r.status === 404 ? 409 : 503, r.status === 409 || r.status === 404 ? "over" : "engine", r.json?.error?.text && r.status === 409 ? r.json.error.text : r.status === 404 ? gone : "That didn't get through. Please press again.");
    return send(res, b.do === "declined" ? 200 : 201, b.do === "declined" ? { ok: true } : await calls.begin({ person: p.person, cookie: p.cookie, place: now.place, places: p.places, typing: b.typing === true, incoming: { ...now, ...r.json?.call, answered_by: open.answered_by } }));
  }
  if (what === "calls" && hold && rest === "stream" && method === "GET") { return calls.follow(hold, personCookie(req), { write: (d) => { if (!res.headersSent) stream(res); res.write(d); }, end: () => res.end(), on: (e, f) => res.on(e, f), get gone() { return res.destroyed; } }); }
  if (what === "calls" && hold && rest === "now" && method === "GET") return calls.follow(hold, personCookie(req), once(req, res));
  if (what === "calls" && hold && rest === undefined && method === "POST") { const b = await readJson(req); if (!["hang_up", "yes", "no", "say", "again", "understood", "warehouse"].includes(b.do)) fail(400, "form", '"do" is hang_up, yes, no, understood, again, warehouse or say.'); await calls.act(hold, personCookie(req), b.do, b.text); return send(res, 200, { ok: true }); }
  fail(404, "not_found", "There is nothing here.");
}
/** One answer instead of a stream, for the page: some proxies hold a stream back until it ends. What the page knows already waits here for something new, at most 10 seconds. -> what ring.follow and calls.follow take as a page */
function once(req, res) {
  const known = new URL(req.url, "http://page").searchParams.get("known"); let last = null;
  const out = () => { clearTimeout(clock); if (!res.headersSent && !res.destroyed) send(res, last ? 200 : 503, last ?? { error: { code: "engine", text: door.down } }); }, clock = setTimeout(out, 10_000);
  res.on("close", () => clearTimeout(clock));
  return { end: out, on: (e, f) => res.on(e, f), get gone() { return res.destroyed; }, write(d) {
    if (!d.startsWith("data: ")) return; const now = JSON.parse(d.slice(6)), seen = createHash("sha256").update(JSON.stringify({ ...now, seconds: 0 })).digest("hex").slice(0, 16);
    last = { seen, now }; if (seen !== known) out();
  } };
}
function limits() { const s = lim.state(); return { free: s.free, idle: s.idle && !calls.any(), minutes_left: Math.floor(s.seconds_left / 60) }; }
const server = createServer((req, res) => {
  answer(req, res).catch((e) => {
    const known = Number.isInteger(e?.status) && typeof e.code === "string"; if (!known) log("error", { name: e?.name, code: e?.code });
    if (res.headersSent) return res.destroy(); send(res, known ? e.status : 500, { error: { code: known ? e.code : "error", text: known ? e.message : "Something went wrong here. Please try again." } });
  });
});
server.requestTimeout = 20_000;
const sockets = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024, perMessageDeflate: false });
server.on("upgrade", (req, socket, head) => {
  const no = (line) => { socket.on("error", () => {}); socket.end(`HTTP/1.1 ${line}\r\nConnection: close\r\n\r\n`); }, m = /^\/api\/calls\/([0-9a-f]{32})\/sound$/.exec(req.url);
  try { ownPage(req); } catch { return no("403 Forbidden"); } if (!m) return no("404 Not Found");
  const drop = () => socket.destroy(); socket.on("error", drop);
  void people.still(personCookie(req)).then((s) => {
    if (socket.destroyed) return; if (s !== "yes") return no(s === "no" ? "401 Unauthorized" : "503 Service Unavailable"); socket.off("error", drop);
    sockets.handleUpgrade(req, socket, head, (ws) => { if (!calls.attach(m[1], personCookie(req), ws)) ws.close(1008); });
  });
});
server.listen(PORT, HOST, () => log("listening", { address: `http://${HOST}:${PORT}`, line: voice.kind }));
// An error nobody caught, in one call, ends that call alone. Anything else ends the program as before: systemd starts it again, and what was said stands in state/.
for (const kind of ["uncaughtException", "unhandledRejection"]) process.on(kind, (e) => { if (calls.fault(e)) return; log("stopped_by_error", { name: e?.name, where: origin(e) }); process.exit(1); });
let closing = false;
for (const s of ["SIGTERM", "SIGINT"]) process.on(s, async () => { if (closing) return; closing = true; ring.close(); server.close(); await calls.close(); log("stopped"); process.exit(0); });
