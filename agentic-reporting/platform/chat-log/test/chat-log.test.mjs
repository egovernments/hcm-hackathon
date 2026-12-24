// node --test. Everything here is made up: the people, the places and the figures. No sign-in service and no data are needed.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { makeServer } from "../server.mjs";
import { read, write } from "../public/address.js";

const dir = mkdtempSync(path.join(tmpdir(), "chat-log-")), now = () => new Date("2026-12-24T10:00:00Z"), J = (l) => l.map((x) => JSON.stringify(x)).join("\n") + "\n{broken\n";
const turn = (at, user, id, why = "finished", more = {}) => ({ at, user, action: "assistant-turn", outcome: why === "error" ? "refused" : "ok", detail: JSON.stringify({ turn: id, why, usd: 9, cards: 1, withheld: 2, ...more }) });
const call = (at, id, usd, ok = true) => ({ at, person: "p_1", turn: id, for: "answer", model: "model-a", input: 100, cached: 10, written: 0, output: 20, usd, ms: 1500, ok, ...(ok ? {} : { error: "No connection" }) });
writeFileSync(path.join(dir, "audit.jsonl"), J([{ ...turn("x", "ONE.asha", "t0"), at: undefined }, turn("2026-12-22T09:00:00Z", "ONE.asha", "t1"), turn("2026-12-23T09:00:00Z", "ONE.asha", "t2"), turn("2026-12-24T09:00:00Z", "ONE.binod", "t3", "error"), turn("2026-12-24T09:30:00Z", "TWO.carla", "t4"), turn("2026-12-23T08:00:00Z", "ONE.national", "t5"),
  { at: "2026-12-24T09:40:00Z", user: "ONE.asha", action: "assistant-share", outcome: "ok", detail: "sent to someone@example.org" }]));
writeFileSync(path.join(dir, "assistant-cost.jsonl"), J([{ at: "2026-12-24T09:00:00Z", person: "p_1", turn: "t3", for: "question" }, call("2026-12-23T09:00:01Z", "t2", 0.25), call("2026-12-23T09:00:03Z", "t2", 0.5), call("2026-12-24T09:00:01Z", "t3", 0.125, false)]));
writeFileSync(path.join(dir, "assistant-lookups.jsonl"), J([{ at: "2026-12-23T09:00:02Z", turn: "t2", role: "state", kind: "breakdown", measure: "m_one", by: "ward", covers: [], asked: [{ ward: "Here" }], rows: 3, came_back: ["Secret ward"] },
  { at: "2026-12-24T09:00:02Z", turn: "t3", role: "state", kind: "value", measure: "m_one", covers: [], asked: [{ ward: "typed words" }, { ward: ["Here", "more typed", "No records yet"], op: "in" }, { lga: "toString" }], dates: { from: "2026-08-01T00:00:00Z", to: "2026-08-05T00:00:00Z" }, filters: [{ dimension: "ward", op: "neq", withheld: true, extra: "x" }, { dimension: "cycle", op: "eq", value: "Cycle 1" }, { dimension: "team", op: "eq", value: "typed words" }], rows: 1, ms: 250 }]));
const settings = path.join(dir, "chat.yaml"); writeFileSync(settings, "x:\n      limits: { usdPerDay: 9, questionsPerPersonPerDay: 150 }\n");

const ROLES = ["national", "state", "district", "supervisor", "analyst", "admin", "partner"], asked = [];
const app = http.createServer((req, res) => {
  asked.push({ url: req.url, headers: req.headers });
  const role = /^hcm_app_443=(\S+)$/.exec(req.headers.cookie ?? "")?.[1], u = new URL(req.url, "http://x"), send = (s, b) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(b)); };
  if (role === "down") return send(503, {}); if (role === "demo") return send(200, { me: { role: "national", signIn: { by: "demo role" } } });
  if (![...ROLES, "other"].includes(role)) return send(401, {});
  if (u.pathname === "/share/me") return send(200, { me: { id: `ONE.${role}`, label: "A person", role: role === "other" ? "national" : role, signIn: { by: "token", username: role, tenant: role === "other" ? "THREE" : "ONE" } } });
  if (u.pathname === "/share/audit" && peopleAway) return send(503, { code: "PEOPLE_UNAVAILABLE" });
  if (u.pathname === "/share/audit") return send(200, { entries: u.searchParams.get("person") === "ONE.asha" ? [{ person: { id: "ONE:some-number", label: "Asha (made up)" } }] : [] });
  if (u.pathname === "/guide/model" && modelAway) return send(503, {});
  if (u.pathname === "/guide/model") return send(200, { measures: [{ key: "m_one", label: "Measure one" }], dims: [{ key: "ward", label: "Ward" }], places: { ward: { Here: {}, "No records yet": {} } } });
  send(404, {});
});
/** Stands for a file that adds a page of its own. */
const more = () => ({ link: { href: "extra/", text: "More" }, pages: ["extra/"], at: async (rest) => rest === "extra/" ? { body: "<p>More</p>", type: "text/html", styles: true } : null });
let server, base, peopleAway = false, modelAway = false; const listen = (s) => new Promise((ok) => s.listen(0, "127.0.0.1", () => ok(`http://127.0.0.1:${s.address().port}`)));
before(async () => {
  server = makeServer({ app: await listen(app), state: dir, settings, more, from: "2026-12-23", now }); base = await listen(server);
});
after(() => { server.close(); app.close(); });
const get = (what, role = "national", o = {}) => fetch(`${base}/chat-log/${what}`, { redirect: "manual", ...o, headers: { ...(role ? { cookie: `other=1; hcm_app_443=${role}; hcm_tenant=ONE` } : {}), ...o.headers } });
const ALL = ["", "app.js", "address.js", "page.css", "tokens.css", "api/turns", "api/turns/t2", "extra/"];

test("every address is for the national role alone", async () => {
  for (const a of ALL) {
    assert.equal((await get(a)).status, 200, a);
    for (const r of ROLES.slice(1)) assert.equal((await get(a, r)).status, 403, `${a} as ${r}`);
    for (const r of [null, "expired", "demo"]) assert.equal((await get(a, r)).status, ["", "extra/"].includes(a) ? 302 : 401, `${a} as ${r}`);
    assert.equal((await get(a, "down")).status, 503, a);
  }
});
test("what a browser claims about itself counts for nothing and goes no further than the cookie", async () => {
  asked.length = 0;
  const r = await get("api/turns", "state", { headers: { "x-demo-role": "national", authorization: "Bearer x", "x-forwarded-user": "someone" } }); assert.equal(r.status, 403);
  assert.deepEqual(asked.map((a) => [a.headers.cookie, a.headers["x-demo-role"], a.headers.authorization, a.headers["x-forwarded-user"]]), [["hcm_app_443=state", undefined, undefined, undefined]]);
});
test("nothing can be written, and no other address exists", async () => {
  const was = readdirSync(dir).map((f) => readFileSync(path.join(dir, f), "utf8")).join();
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) for (const a of ALL) assert.equal((await get(a, "national", { method })).status, 405, `${method} ${a}`);
  for (const a of ["extra/x", "../server.mjs", "public/app.js", "server.mjs", "constructor", "api", "fonts/none.woff2"]) assert.equal((await get(a)).status, 404, a);
  assert.equal(readdirSync(dir).map((f) => readFileSync(path.join(dir, f), "utf8")).join(), was);
});
test("answers from the first day on, of the person's own programme, with the cost of their model calls", async () => {
  const d = await (await get("api/turns")).json();
  assert.deepEqual(d.turns.map((t) => [t.id, t.person, t.result, t.usd, t.calls, t.looked, t.failed]), [["t3", "Person 2", "error", 0.125, 1, 1, 1], ["t2", "Asha (made up)", "finished", 0.75, 2, 1, 0], ["t5", "A person", "finished", 9, 0, 0, 0]]);
  assert.deepEqual(d.today, { usd: 0.125, usdLimit: 9, mostQuestions: 1, questionsLimit: 150 });
  assert.equal((await (await get("api/turns", "other")).json()).turns.length, 0); assert.equal((await get("api/turns/t2", "other")).status, 404); assert.equal((await get("api/turns/t1")).status, 404);
  assert.doesNotMatch(JSON.stringify(d), /ONE\.|p_1/);
});
test("one answer opened: look-ups by their name, model calls, and no list of places that came back", async () => {
  const text = await (await get("api/turns/t2")).text(), d = JSON.parse(text);
  assert.deepEqual(d.looked.map((l) => [l.measure, l.by, l.asked, l.rows]), [["Measure one", "Ward", [{ Ward: "Here" }], 3]]); assert.equal(d.calls.length, 2); assert.doesNotMatch(text, /Secret/);
  assert.equal((await (await get("api/turns/t3")).json()).calls[0].error, "No connection");
});
test("a look-up's dates, filters and time where they were recorded, and nothing made up where they weren't", async () => {
  const [l] = (await (await get("api/turns/t3")).json()).looked, [old] = (await (await get("api/turns/t2")).json()).looked;
  assert.deepEqual([l.dates.from, l.filters, l.seconds], ["2026-08-01T00:00:00Z", [{ dimension: "Ward", op: "neq", withheld: true }, { dimension: "cycle", op: "eq", value: "Cycle 1" }, { dimension: "team", op: "eq", withheld: true }], 0.25]); assert.equal("filters" in old, false);
});
test("a place is shown only when the campaign's list has it, and nothing somebody typed", async () => {
  const get3 = async () => { const text = await (await get("api/turns/t3")).text(); assert.doesNotMatch(text, /typed/); return JSON.parse(text).looked[0].asked; };
  assert.deepEqual(await get3(), [{ Ward: "a place that isn't known" }, { Ward: ["Here", "a place that isn't known", "No records yet"], op: "in" }, { lga: "a place that isn't known" }]);
  modelAway = true; try { assert.deepEqual((await get3())[0], { ward: "a place that can't be checked just now" }); } finally { modelAway = false; }
});
test("when the audit can't look people up, the page says so; an empty answer is only a number", async () => {
  assert.equal((await (await get("api/turns")).json()).notes.names, undefined);
  peopleAway = true; try { const d = await (await get("api/turns")).json(); assert.match(d.notes.names, /can't be looked up/); assert.equal(d.turns[1].person, "Person 1"); } finally { peopleAway = false; }
});
test("the address holds dates, result, page of the list and the opened answer, also on the way through the sign-in", async () => {
  const at = "?from=2026-12-23&to=2026-12-24&result=error&offset=25&open=t_1-a"; assert.equal(write(read(at)), at); assert.equal(write(read("")), "");
  assert.equal(write(read("?from=x&to=2026-1-1&result=<b>&offset=-1&open=a/b&next=//other.example")), "");
  const next = async (s) => new URL((await get(s, null)).headers.get("location"), "http://x").searchParams.get("next");
  assert.equal(await next(at), `/chat-log/${at}`); assert.equal(await next("?open=a/b&x=1"), "/chat-log/"); assert.equal(await next(""), "/chat-log/");
});
test("without a file that adds pages, ours works alone", async () => {
  const alone = makeServer({ app: "http://127.0.0.1:1", state: dir, from: "2026-12-23", now }), at = await listen(alone), r = await fetch(`${at}/chat-log/extra/`, { redirect: "manual" }); alone.close();
  assert.equal(r.status, 401); assert.deepEqual((await (await get("api/turns")).json()).more, { href: "extra/", text: "More" });
});
