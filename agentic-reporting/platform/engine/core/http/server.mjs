// The addresses of the engine (CONTRACT.md 9 and 12.30, ui/dev/API.md). Each asks who it is first, then the part that knows the answer.
import { createServer } from "node:http";
import { ClockError } from "../clock.mjs";
import { EventError } from "../event.mjs";
import { LogUnavailable } from "../log.mjs";
import { mayRun, maySee } from "../people.mjs";
import { makeView, visible } from "../visible.mjs";
import { HttpError, readJson, sameOrigin, send } from "./answer.mjs";
import { isPublic } from "./session.mjs";
import { makeReading } from "./reading.mjs";
import { makeStatic } from "./static.mjs";
import { makeWriting } from "./writing.mjs";

const no = (status, code, text) => { throw new HttpError(status, code, text); };
const missing = () => no(503, "not_running", "This part of the engine isn't running.");

/** Any error -> [status, body]. What isn't meant for people is only logged. */
function problem(e) {
  if (e instanceof LogUnavailable) return [503, { error: { code: "no_room", text: "This can't be stored right now. Nothing was received; please send it again later." } }];
  if (e instanceof EventError) return [["TOO_LONG", "TOO_BIG"].includes(e.code) ? 413 : 400, { error: { code: e.code.toLowerCase(), text: e.message } }];
  if (e instanceof ClockError) return [400, { error: { code: "clock", text: e.message } }];
  // Our own errors, the gate's, and the share service's when a Keycloak sign-in is refused: each has a status, a code and a sentence for people.
  if (Number.isInteger(e?.status) && e.status >= 400 && e.status < 600 && typeof e.code === "string") return [e.status, { error: { code: String(e.code).toLowerCase(), text: e.message }, ...(e.request && { request: e.request }), ...(e.by && e.at && { by: e.by, at: e.at }) }];
  console.error(`http: ${e?.stack ?? e}`);
  return [500, { error: { code: "error", text: "Something went wrong here. Nothing was changed on purpose; please try again." } }];
}

const CARES = new Set(["supervisor", "district", "state", "national"]); // the roles that can be responsible for a place, or a boss up from there
export function makeServer(core, { session, streamEvery, hosts, pages, shared, health, places, roleLabel, mayStore }) {
  const view = makeView({ log: core.log, seal: core.seal }), files = makeStatic({ pages, shared });
  const reading = makeReading(core, { view, roleLabel, refresh: (who, req) => session.who(req), every: streamEvery }), writing = makeWriting(core, { places, mayStore });
  const gate = () => core.parts.gate ?? missing(), agents = () => core.parts.agents ?? missing();
  const run = (who) => { if (!mayRun(who)) no(403, "role", "Only national and state managers can change this."); };
  const actor = (who) => ({ kind: "person", id: who.id, role: who.role });
  const withCare = (me) => me.may.see && CARES.has(me.person.role) && core.parts.gate?.care ? { ...me, may: { ...me.may, care: true } } : me;
  const items = (x, name) => Array.isArray(x) ? { [name]: x } : x;

  // A person proposes an action by hand. The gate decides everything, as for an agent; here only the form is checked, and a story's stand-in id is turned back.
  const BY_HAND = ["action", "place", "to", "text", "hours", "chain", "key"], campaign = () => ({ campaign: core.parts.feeder?.feed.campaign ?? null }), byHand = (b) => {
    const strange = Object.keys(b).find((k) => !BY_HAND.includes(k)); if (strange) no(400, "form", `"${strange.slice(0, 40)}" isn't known here.`);
    if (b.chain !== undefined && typeof b.chain !== "string") no(400, "form", '"chain" is the id of a story.');
    return { ...b, ...(b.chain !== undefined && { chain: view.idOf(b.chain) ?? b.chain }) };
  };

  const wanted = (b, more = []) => { const strange = Object.keys(b).find((k) => !["place", "medicine", "quantity", "again", ...more].includes(k)); if (strange) no(400, "form", `"${strange.slice(0, 40)}" isn't known here.`); return b; };

  const GET = {
    "/api/status": (who) => core.status(who),
    "/api/events": (who, q) => reading.events(who, { after: q.get("after"), limit: q.get("limit") }),
    "/api/stories": (who, q) => reading.stories(who, q.get("last")),
    "/api/approvals": (who) => gate().waiting(who),
    "/api/unseen": (who) => ({ items: gate().unseen(who).filter((x) => visible(x.event, who)).map((x) => ({ ...x, event: reading.show(x.event, who) })) }),
    "/api/proposals/options": (who, q) => gate().canPropose(who, q.get("chain") ? { chain: view.idOf(q.get("chain")) ?? q.get("chain") } : {}),
    "/api/agents": async (who) => items(await agents().agents(who), "agents"),
    "/api/rules": async (who) => items(await gate().rules(who), "rules"),
    "/api/actions": async (who) => items(await gate().actions(who), "actions"),
    "/api/mode": () => { const m = core.modeOf(); return { mode: m.value, since: m.since }; },
    "/api/calls": (who) => core.parts.calls ? core.parts.calls.list(who) : { on: false, calls: [] },
    "/api/warehouse": (who) => gate().warehouse.list(who),
    "/api/parked": (who) => ({ items: core.subscriptions.parked().filter((p) => visible({ type: p.type, place: p.place }, who)) }),
  };
  const POST = {
    "/api/capture": (who, b) => [202, writing.capture(who, b)],
    "/api/reply": (who, b) => [202, writing.reply(who, b)],
    "/api/proposals/check": (who, b) => [200, gate().checkByHand(who, byHand(b), campaign())], // what would happen; writes nothing
    "/api/proposals": (who, b) => { const x = byHand(b); if (!(typeof x.key === "string" && /^[\w.:-]{8,100}$/.test(x.key))) no(400, "form", '"key" is missing: 8 to 100 letters and digits, a new one for each proposal.'); if (!mayStore()) no(503, "no_room", "This can't be stored right now. Nothing was proposed; please try again later."); return [200, gate().proposeByHand(who, x, campaign())]; },
    "/api/warehouse/check": (who, b) => [200, gate().warehouse.check(who, wanted(b), campaign())], // what a yes would mean; writes nothing
    "/api/warehouse": (who, b) => { const x = wanted(b, ["key", "by", "contents_hash"]); if (!mayStore()) no(503, "no_room", "This can't be stored right now. The warehouse wasn't asked; please try again later."); return [200, gate().warehouse.ask(who, x, campaign())]; },
    "/api/mode": (who, b) => { run(who); const { in_flight } = gate().setMode(b.mode, who), m = core.modeOf(); return [200, { mode: m.value, since: m.since, in_flight: in_flight ?? [] }]; },
    "/api/clock": (who, b) => { run(who); core.setClock({ at: b.at, speed: b.speed }, actor(who)); return [200, { clock: core.status(who).clock }]; },
  };
  const WITH_ID = {
    "GET chain": (who, id) => { const list = reading.chain(who, id); return [200, { chain: reading.show(list[0], who).chain, events: list.map((e) => reading.show(e, who)), can_reply: gate().canReply(who, list), next: reading.cursor(reading.end()) }]; },
    // The gate checks whether the collected message is this person's to read. A story that began outside their area gets its stand-in id here too.
    "GET held": (who, id) => { const { total, outside, items } = gate().held(id, who); return [200, { total, outside, items: items.map((x) => { const first = core.get(x.chain); return { ...x, chain: first ? reading.show(first, who).chain : null }; }) }]; },
    "POST approvals": (who, id, b) => [200, gate().answer({ asked: id, who, yes: b.yes, contents_hash: b.contents_hash, result: b.result, again: b.again })],
    "POST unseen": (who, id, b) => { if (b.seen !== true) no(400, "form", 'Send { "seen": true }.'); return [200, gate().seen(id, who)]; },
    // "I'm looking after this": the gate decides who may, and writes it. A page may only have a stand-in id for a story that began elsewhere.
    "POST care": (who, id, b) => { if (![undefined, true, false].includes(b.instead)) no(400, "form", '"instead" is true or missing.'); if (!mayStore()) no(503, "no_room", "This can't be stored right now. Please try again later."); return [200, gate().care(view.idOf(id) ?? id, who, { instead: b.instead === true })]; },
    "POST calls": (who, id, b) => { if (!core.parts.calls) no(404, "not_found", "There is no such call."); if (!mayStore()) no(503, "no_room", "This can't be stored right now. Please try again later."); return [200, core.parts.calls.act(who, id, b, writing.inCall)]; },
    "POST parked": async (who, id, b) => {
      run(who); if (!["retry", "settle"].includes(b.how)) no(400, "form", '"how" is retry or settle.');
      const e = core.get(id), r = e && visible(e, who) ? await core.subscriptions.resume(String(b.handler), id, b.how, actor(who)) : null;
      return r ? [200, r] : no(404, "not_found", "Nothing like that is waiting.");
    },
  };

  async function answer(req, res) {
    const url = new URL(req.url, "http://engine"), path = url.pathname, { method } = req, q = url.searchParams;
    // Under a public name only the entrance made for exactly that name answers. So a wrong setting or a wrong proxy line can't put any other entrance on the internet.
    if (isPublic(req.headers.host) && !hosts.has(req.headers.host.toLowerCase())) no(421, "host", "The engine isn't open under this name.");
    if (path === "/health" && method === "GET") return send(res, 200, health());
    if (path.startsWith("/auth/") && session.handle) { if (!await session.handle(req, res)) no(404, "not_found", "There is nothing here."); return; }
    if (!path.startsWith("/api/")) return ["GET", "HEAD"].includes(method) ? files(path, res, method === "HEAD") : no(405, "method", "That isn't possible here.");
    if (!["GET", "POST"].includes(method)) no(405, "method", "That isn't possible here.");
    // A browser sends the cookie along for any page, so a change has to come from ours. Another tool of ours sends the person's own token instead, which no foreign page has.
    if (method === "POST" && !(session.handle && req.headers.authorization)) sameOrigin(req, hosts);
    if (path === "/api/people" && method === "GET") return send(res, 200, session.people());
    if (path === "/api/sign-in" && method === "POST") { const [a, c] = session.signIn((await readJson(req)).person); return send(res, 200, withCare(a), { "set-cookie": c }); }
    const who = await session.who(req);
    if (path === "/api/me" && method === "GET") return send(res, 200, withCare(session.inform(who)));
    if (!maySee(who)) no(403, "role", "The engine isn't open to your role.");
    if (path === "/api/stream" && method === "GET") return reading.follow(who, req, res, req.headers["last-event-id"] ?? q.get("after"));
    const [, , what, id, rest] = path.split("/"), body = method === "POST" ? await readJson(req) : null;
    if (id !== undefined && rest === undefined && Object.hasOwn(WITH_ID, `${method} ${what}`)) { let real; try { real = decodeURIComponent(id); } catch { no(404, "not_found", "There is nothing here."); } return send(res, ...await WITH_ID[`${method} ${what}`](who, real, body)); }
    const table = method === "GET" ? GET : POST;
    if (!Object.hasOwn(table, path)) no(404, "not_found", "There is nothing here.");
    return method === "GET" ? send(res, 200, await table[path](who, q)) : send(res, ...await table[path](who, body));
  }
  const server = createServer((req, res) => {
    answer(req, res).catch((e) => { const [status, body] = problem(e); if (res.headersSent) res.destroy(); else send(res, status, body, status === 413 ? { connection: "close" } : {}); });
  });
  server.requestTimeout = 20_000;
  return { server, close: () => { reading.closeAll(); server.close(); server.closeAllConnections(); } };
}
