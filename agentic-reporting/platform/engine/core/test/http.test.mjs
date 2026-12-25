// The whole program over HTTP, as a process of its own.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openLog } from "../log.mjs";
import { pick } from "./port.mjs";

let BASE; const state = mkdtempSync(join(tmpdir(), "engine-http-")); let child, out = "";
async function up() {
  const port = await pick(); BASE = `http://127.0.0.1:${port}`; out = "";
  child = spawn(process.execPath, [join(import.meta.dirname, "../../index.mjs")], { env: { PATH: process.env.PATH, HOME: process.env.HOME, ENGINE_HOST: "127.0.0.1", ENGINE_PORT: String(port), ENGINE_STATE: state, ENGINE_THINK: "stand-in", ENGINE_SPEED: "0" }, stdio: ["ignore", "pipe", "pipe"] });
  for (const s of [child.stdout, child.stderr]) s.on("data", (b) => { out += b; });
  for (const end = Date.now() + 90_000; Date.now() < end;) { // a full machine needs up to 35 s for a start
    if (child.exitCode !== null) throw new Error(out);
    try { if ((await (await fetch(`${BASE}/health`)).json()).engine === "hack-engine" && out.includes(`engine on ${BASE}`)) return; } catch { /* not yet */ } // our own process says it listens: another copy answers just the same
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error(`no start: ${out}`);
}
const kill = () => new Promise((r) => { child.once("exit", r); child.kill("SIGKILL"); });
before(up); after(async () => { await kill(); rmSync(state, { recursive: true, force: true }); });

const cookies = {};
async function call(who, path, body, headers = {}) {
  if (who && !cookies[who]) { const r = await fetch(`${BASE}/api/sign-in`, { method: "POST", headers: { origin: BASE, "content-type": "application/json" }, body: JSON.stringify({ person: who }) }); assert.equal(r.status, 200); cookies[who] = r.headers.get("set-cookie").split(";")[0]; }
  const r = await fetch(BASE + path, { method: body ? "POST" : "GET", headers: { ...(who && { cookie: cookies[who] }), ...(body && { origin: BASE, "content-type": "application/json" }), ...headers }, body: body && JSON.stringify(body) });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* a page */ } return { status: r.status, json, text, headers: r.headers };
}
const NUMBER = /0803[ -]?123|123[ -]?4567/; // not only "0803": an event's id holds these four digits by chance now and then
const HOME = "Zemebodor/Belepim/Belozu", sms = (key, more) => ({ channel: "sms", place: HOME, text: "SPAQ is finished", key, ...more });

test("without a sign-in, from elsewhere, or in a role that is shut out: nothing", async () => {
  assert.equal((await call(null, "/api/status")).status, 401); assert.equal((await call(null, "/api/status", null, { cookie: "engine_person=abc" })).status, 401);
  for (const p of ["/api/status", "/api/events", "/api/stream", "/api/approvals", "/api/rules"]) { const r = await call("partner", p); assert.equal(r.status, 403, p); assert.equal(r.json.error.code, "role"); }
  assert.equal((await call("partner", "/api/me")).json.may.see, false);
  assert.equal((await call("national", "/api/capture", sms("o1"), { origin: "http://evil.example" })).status, 403);
  assert.equal((await call("district", "/api/clock", { speed: 1 })).status, 403);
  for (const p of ["/../core/log.mjs", "/%2e%2e/package.json", "/shared/%2e%2e/%2e%2e/platform/engine/package.json", "/shared/../../README.md", "/js/figures.mjs", "/js/../../../../../app/catalogue/definitions.json"]) assert.equal((await call(null, p)).status, 404, p);
  const rule = await call(null, "/js/percent.js"); assert.equal(rule.status, 200); assert.match(rule.headers.get("content-type"), /javascript/); assert.match(rule.text, /export const percent /); // the one file from outside the pages
});
test("a message comes in once; its key can't be used for something else; numbers are masked", async () => {
  const a = await call("supervisor", "/api/me"); const place = a.json.places[0]; assert.equal(place, "Zemebodor/Belepim/Triavizu");
  const m = sms("k1", { place, text: "none left, call 0803 123 4567" }), one = await call("supervisor", "/api/capture", m), two = await call("supervisor", "/api/capture", m);
  assert.deepEqual([one.status, one.json.new, one.json.masked, two.json.new, two.json.event.id], [202, true, true, false, one.json.event.id]);
  assert.equal((await call("supervisor", "/api/capture", { ...m, text: "other" })).status, 409); assert.equal((await call("supervisor", "/api/capture", { ...m, channel: "call" })).status, 409);
  assert.equal((await call("supervisor", "/api/capture", sms("k2"))).status, 404, "a neighbouring ward"); assert.equal((await call("district", "/api/capture", { ...m })).json.new, true, "another person's key");
  assert.equal((await call("district", "/api/capture", sms("k3", { text: "x".repeat(1001) }))).status, 413); assert.equal((await call("district", "/api/capture", sms("k4", { text: "x".repeat(20000) }))).status, 413);
  assert.equal((await call("district", "/api/capture", sms("k5", { type: "action.done" }))).status, 400); assert.doesNotMatch(JSON.stringify((await call("national", "/api/stories")).json), NUMBER);
});
test("people read only their own area, and a foreign story looks like an unknown one", async () => {
  const e = (await call("district", "/api/capture", sms("r1"))).json.event, find = async (who) => (await call(who, "/api/stories")).json.stories.some((s) => s.chain === e.chain);
  assert.equal(await find("district"), true); assert.equal(await find("national"), true); assert.equal(await find("district-2"), false); assert.equal(await find("supervisor"), false);
  const [foreign, unknown] = [await call("district-2", `/api/chain/${e.chain}`), await call("district-2", "/api/chain/ev_nothing")]; assert.equal(foreign.status, 404); assert.equal(foreign.text, unknown.text);
  const got = (await call("district-2", "/api/events?limit=1000")).json; assert.ok(got.events.length > 100); assert.ok(got.events.every((x) => x.place === null || x.place.startsWith("Zemebodor/Kelodor")));
  for (const x of got.events) for (const k of ["seq", "key", "prev", "hash"]) assert.equal(x[k], undefined); assert.ok(got.events.filter((x) => x.type === "login").every((x) => !(x.data.count < 5) || x.data.count === null));
  assert.equal((await call("national", "/api/events?after=nonsense")).status, 409);
});
test("the engine's own made-up people: the ward's supervisor sees it; a partner and an administrator see nothing; a foreign analyst nothing of it", async () => {
  const e = (await call("supervisor-3", "/api/capture", sms("p1", { text: "zqxward is out" }))).json.event; assert.deepEqual((await call("supervisor-3", "/api/me")).json.places, [HOME]);
  assert.equal((await call("supervisor-3", `/api/chain/${e.chain}`)).status, 200);
  for (const who of ["partner-2", "admin"]) {
    const me = (await call(who, "/api/me")).json; assert.deepEqual([me.may.see, me.may.mode, me.may.capture, me.places], [false, false, false, []], who);
    for (const p of ["/api/status", "/api/events", "/api/stream", "/api/approvals", "/api/rules", "/api/agents", "/api/actions", "/api/stories", "/api/mode", "/api/unseen", "/api/parked", `/api/chain/${e.chain}`]) assert.equal((await call(who, p)).status, 403, `${who} ${p}`);
    assert.equal((await call(who, "/api/capture", sms("p2"))).status, 403); assert.equal((await call(who, "/api/mode", { mode: "normal" })).status, 403);
  }
  const [hidden, unknown] = [await call("analyst-2", `/api/chain/${e.chain}`), await call("analyst-2", "/api/chain/ev_nothing")]; assert.equal(hidden.status, 404); assert.equal(hidden.text, unknown.text);
  const got = await call("analyst-2", "/api/events?limit=1000"); assert.equal(got.status, 200); assert.ok(got.json.events.length > 0); assert.ok(got.json.events.every((x) => x.place === null || x.place.startsWith("Kelerizu")));
  for (const p of ["/api/events?limit=1000", "/api/stories", "/api/approvals", "/api/status"]) assert.doesNotMatch((await call("analyst-2", p)).text, /zqxward|Zemebodor/, p);
  assert.equal((await call("analyst-2", "/api/capture", sms("p3"))).status, 404); assert.equal((await call("analyst-2", "/api/mode", { mode: "normal" })).status, 403);
});
test("the list behind a collected message: an unknown id, somebody else's action and a role that is shut out", async () => {
  const [unknown, other] = [await call("district", "/api/held/act_nothing"), await call("district-2", "/api/held/ev_nothing")]; assert.equal(unknown.status, 404); assert.equal(unknown.text, other.text); assert.equal((await call("partner", "/api/held/act_nothing")).status, 403); assert.equal((await call(null, "/api/held/act_nothing")).status, 401);
});
test("I'm looking after this: the responsible person and their bosses, one at a time; it closes nothing", async () => {
  const e = (await call("supervisor-3", "/api/capture", sms("c1", { text: "a girl has fever" }))).json.event, path = `/api/care/${e.chain}`; let first;
  for (let i = 0; i < 100; i++) { first = await call("district", path, {}); if (first.status !== 404) break; await new Promise((r) => setTimeout(r, 50)); } // until the word list has seen it
  assert.equal(first.status, 200); assert.equal(first.json.by.role, "district"); assert.deepEqual((await call("district", path, {})).json, first.json, "the same person again");
  const taken = await call("state", path, {}); assert.equal(taken.status, 409); assert.equal(taken.json.error.code, "taken"); assert.deepEqual([taken.json.by, taken.json.at], [first.json.by, first.json.at]);
  assert.equal((await call("state", path, { instead: true })).json.by.role, "state"); assert.equal((await call("analyst", path, {})).status, 403); assert.equal((await call("partner", path, {})).status, 403);
  const [foreign, unknown] = [await call("district-2", path, {}), await call("district-2", "/api/care/ev_nothing", {})]; assert.equal(foreign.status, 404); assert.equal(foreign.text, unknown.text); assert.equal((await call("district", path, { instead: "x" })).status, 400);
  const taken2 = (await call("district", `/api/chain/${e.chain}`)).json.events.filter((x) => x.type === "report.taken"); assert.deepEqual(taken2.map((x) => x.data.by.role), ["district", "state"]); assert.ok((await call("district", "/api/stories?last=1")).json.stories.some((s) => s.chain === e.chain));
  assert.equal((await call("district", "/api/me")).json.may.care, true); for (const who of ["analyst", "partner", "admin"]) assert.equal((await call(who, "/api/me")).json.may.care, undefined, who);
});
test("a proposal by hand: what the page can choose, what would happen, once per key, and nobody outside the area ever reads it", async () => {
  assert.equal((await call("national", "/api/mode", { mode: "normal" })).status, 200);
  const what = (key, more) => ({ action: "stock.request", place: HOME, to: { role: "warehouse", place: "Zemebodor/Belepim" }, text: `zqxhand please send more, call 0803 123 4567`, ...(key && { key }), ...more }), post = (who, b, path = "") => call(who, `/api/proposals${path}`, b);
  const { actions } = (await call("district", "/api/proposals/options")).json, stock = actions.find((x) => x.id === "stock.request"); assert.ok(stock.places.some((x) => x.place === HOME && x.to.some((t) => t.role === "warehouse")));
  const count = async () => { const db = new DatabaseSync(join(state, "log.db"), { readOnly: true }); try { return db.prepare("select body from events").all().filter((r) => JSON.parse(r.body).type === "proposal.made").length; } finally { db.close(); } }, before = await count();
  const check = await post("district", what(), "/check"); assert.deepEqual([check.status, check.json.level, check.json.waits_for.role], [200, "ask", "state"], check.text); assert.equal(await count(), before, "a check writes nothing");
  const one = await post("district", what("by-hand-1")), two = await post("district", what("by-hand-1")); assert.deepEqual([one.status, one.json.state, one.json.waits_for.role], [200, "waiting", "state"], one.text); assert.deepEqual([two.json.action_id, two.json.chain], [one.json.action_id, one.json.chain]); assert.equal(await count(), before + 1);
  assert.equal((await post("district", what("by-hand-1", { text: "other" }))).status, 409); assert.equal((await post("district", what())).status, 400, "no key"); assert.equal((await post("district", what("by-hand-2", { level: "act" }))).status, 400, "an unknown field"); assert.equal((await post("district", what("by-hand-3", { chain: 7 }))).status, 400);
  assert.equal((await call("district", "/api/proposals", what("by-hand-4"), { origin: "http://evil.example" })).status, 403);
  const { chain } = one.json, story = (await call("state", `/api/chain/${chain}`)).json.events, made = story.find((e) => e.type === "proposal.made"); assert.equal(made.data.proposed_by.role, "district"); assert.match(made.data.text, /zqxhand/); assert.equal(made.actor.id, undefined);
  const reads = ["/api/events?limit=1000", "/api/stories", "/api/approvals", "/api/unseen", "/api/status", `/api/chain/${chain}`];
  for (const who of ["district", "state", "national", "supervisor-3"]) { assert.equal((await call(who, `/api/chain/${chain}`)).status, 200, who); for (const p of reads) assert.doesNotMatch((await call(who, p)).text, NUMBER, `${who} ${p}`); }
  const unknown = await call("district-2", "/api/chain/ev_nothing");
  for (const who of ["district-2", "supervisor", "analyst-2", "partner", "partner-2", "admin"]) { // another district, another ward, another state, and roles that are shut out
    for (const p of reads) assert.doesNotMatch((await call(who, p)).text, /zqxhand/, `${who} ${p}`);
    const r = await post(who, what(`by-hand-${who}`)), seen = await call(who, `/api/chain/${chain}`); assert.ok([403, 404].includes(r.status), `${who} ${r.text}`); if (seen.status !== 403) assert.equal(seen.text, unknown.text, who);
    const o = await call(who, "/api/proposals/options"); if (o.status === 200) assert.ok(o.json.actions.every((x) => x.places.every((y) => !y.place.startsWith("Zemebodor/Belepim/Belozu"))), who); else assert.equal(o.status, 403, who);
    const joined = await post(who, { action: "task.create", place: HOME, text: "x", chain, key: `by-hand-c-${who}` }); assert.ok([403, 404].includes(joined.status), `${who} ${joined.text}`);
  }
  assert.equal(await count(), before + 1, "nothing of that is stored");
});
test("the status tells 0 from not known, and marks what is simulated", async () => {
  const s = (await call("district", "/api/status")).json; assert.equal(s.today.records.value, 0, "06:00, nobody has started"); assert.ok(s.records_total.value > 100); assert.equal(s.today.sign_ins.stand_in, true);
  for (const p of s.parts.filter((x) => x.last_at === null)) assert.notEqual(p.state, "ok"); assert.equal(s.log.ok, true); assert.deepEqual(s.last_data_by_place.map((p) => p.place), ["Zemebodor/Belepim/Belozu", "Zemebodor/Belepim/Triavizu"]);
  await call("national", "/api/clock", { at: "2026-07-14T09:30:00Z" }); const n = (await call("national", "/api/status")).json; assert.ok(n.today.records.value > 0); assert.ok(n.today.workers_sent.value >= 6);
  const silent = (await call("supervisor", "/api/status")).json; assert.equal(silent.today.records.value, 0); assert.ok(silent.today.last_data.value < "2026-07-13");
});
test("the stream gives what was missed, then what comes, and skips what is foreign", async () => {
  const from = (await call("district-2", "/api/stories")).json.next, stop = new AbortController(); await call("district", "/api/capture", sms("s1"));
  await call("district-2", "/api/sign-in"); const r = await fetch(`${BASE}/api/stream?after=${encodeURIComponent(from)}`, { headers: { cookie: cookies["district-2"] }, signal: stop.signal }); let text = ""; const d = new TextDecoder();
  setTimeout(() => call("district-2", "/api/capture", sms("s2", { place: "Zemebodor/Kelodor/Pluarambo", text: "ours" })), 100);
  try { for await (const b of r.body) { text += d.decode(b, { stream: true }); if (/"ours"/.test(text)) stop.abort(); } } catch (e) { assert.ok(stop.signal.aborted, e.message); }
  assert.match(text, /event: skip/); assert.match(text, /event: status/); assert.match(text, /id: \S+\nevent: log/); assert.doesNotMatch(text, /SPAQ is finished/);
});
test("killed while messages come in: whatever was confirmed is there, once, and the chain is whole", async () => {
  const done = []; let n = 0;
  for (let round = 0; round < 3; round++) {
    let ended = null; const sending = (async () => { for (;;) { const key = `kill${n++}`; try { const r = await call(["national", "state", "district"][n % 3], "/api/capture", sms(key)); if (r.status === 202) done.push(r.json.event.id); else if (r.status !== 503) throw new Error(`answer ${r.status}`); } catch (e) { ended = e; return; } } })();
    const enough = done.length + 4; for (const end = Date.now() + 30_000; done.length < enough;) { assert.ok(!ended && Date.now() < end, `the messages stopped before the engine was killed: ${ended?.message ?? "too slow"}`); await new Promise((r) => setTimeout(r, 7 + round * 5)); } await kill(); await sending; await up();
  }
  await kill(); const log = openLog(join(state, "log.db")); assert.equal(log.verify().ok, true); assert.ok(done.length > 5); for (const id of done) assert.ok(log.byId(id), id);
  const fed = log.read({ limit: 5000 }).filter((e) => e.source === "feeder"); assert.equal(new Set(fed.map((e) => e.key)).size, fed.length); log.close(); await up();
});
test("calls are off by default: nothing rings, there is no call to answer, and a report by call comes in as before", async () => {
  assert.deepEqual((await call("district", "/api/calls")).json, { on: false, calls: [] }); assert.equal((await call(null, "/api/calls")).status, 401); assert.equal((await call("partner", "/api/calls")).status, 403);
  assert.equal((await call("district", "/api/calls/ev_nothing", { do: "picked_up" })).status, 404);
  assert.equal((await call("supervisor-3", "/api/capture", { channel: "call", place: HOME, text: "no medicine in Kelodor", key: "calls-off-1", confirmed: true })).status, 202);
});
