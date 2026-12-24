// C2: the real process over HTTP on 127.0.0.1:18591, each time with a fresh folder, made-up data and the stand-in model.
//   node gate/test/prove-http.mjs
import "../../../../services/share/test/people-list.mjs"; // a made-up list of names, which the engine below gets too: without one it holds every text back
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const HOME = join(import.meta.dirname, "../.."), PORT = 18591, BASE = `http://127.0.0.1:${PORT}`, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BELOZU = "Zemebodor/Belepim/Belozu";
const until = async (what, test, ms = 20_000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) { const x = await test(); if (x) return x; } throw new Error(`${what}: not within ${ms / 1000} s`); };
const health = async () => { try { return await (await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(1000) })).json(); } catch { return null; } };

async function engine(state, env = {}) {
  assert.equal(await health(), null, "something else already answers on this port");
  let out = ""; const child = spawn(process.execPath, ["index.mjs"], { cwd: HOME, stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env.PATH, HOME: process.env.HOME, NAMES_LIST: process.env.NAMES_LIST, ENGINE_HOST: "127.0.0.1", ENGINE_PORT: String(PORT), ENGINE_STATE: state, ENGINE_THINK: "stand-in", ENGINE_FEED: join(HOME, "core/feed/sample.jsonl"), ...env } });
  for (const s of [child.stdout, child.stderr]) s.on("data", (b) => { out += b; });
  const gone = new Promise((r) => child.once("exit", r)), cookies = {};
  process.once("exit", () => child.kill("SIGKILL"));
  await until("start", async () => { if (child.exitCode !== null) throw new Error(`the engine ended: ${out.slice(-800)}`); return (await health())?.mode; }).catch((e) => { child.kill("SIGKILL"); throw new Error(`${e.message}\n${out.slice(-800)}`); });
  const raw = (cookie, method, path, body) => fetch(BASE + path, { method, headers: { origin: BASE, ...(cookie && { cookie }), ...(body && { "content-type": "application/json" }) }, body: body && JSON.stringify(body) });
  async function call(person, method, path, body) {
    cookies[person] ??= (await raw(null, "POST", "/api/sign-in", { person })).headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const r = await raw(cookies[person], method, path, body); return { status: r.status, body: await r.json() };
  }
  const ok = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[1]} ${a[2]}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`); return r.body; };
  return { call, ok, events: async () => { const all = []; for (let after = "", more = true; more;) { const r = await ok("national", "GET", `/api/events?after=${encodeURIComponent(after)}`); all.push(...r.events); more = r.more; after = r.next; } return all; },
    chain: async (id) => (await ok("national", "GET", `/api/chain/${id}`)).events,
    outbox: () => (existsSync(join(state, "outbox.jsonl")) ? readFileSync(join(state, "outbox.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []),
    end: async (signal = "SIGTERM") => { child.kill(signal); await gone; } };
}
/** Real time since the first event, then campaign time. */
const list = (events) => events.forEach((e, i) => console.log(`  ${String(i + 1).padStart(2)}. +${String(Date.parse(e.recorded_at) - Date.parse(events[0].recorded_at)).padStart(5)} ms  ${e.at.slice(5, 19)}  ${e.type.padEnd(18)} ${[e.data.action ?? e.data.rule, e.data.level, e.data.answer, e.data.waits_for && `waits for ${e.data.waits_for.role}`, e.data.to && `to ${e.data.to.role} ${e.data.to.place}`, e.type === "rule.skipped" && e.data.reason].filter(Boolean).join(" | ")}`));
const fresh = () => mkdtempSync(join(tmpdir(), "gate-c2-"));
const report = (e, key) => e.ok("supervisor-3", "POST", "/api/capture", { channel: "sms", place: BELOZU, text: "We ran out of SPAQ", key });
const asked = (e, kind = "ask") => until(`a request (${kind})`, async () => (await e.ok("district", "GET", "/api/approvals")).items.find((x) => x.kind === kind && x.action.id === "stock.request"));

async function story() {
  const e = await engine(fresh()); await e.ok("national", "POST", "/api/mode", { mode: "normal" });
  const start = performance.now(), { event } = await report(e, "c2-1"), r = await asked(e), toAsk = performance.now() - start;
  const path = `/api/approvals/${encodeURIComponent(r.id)}`, yes = { yes: true, contents_hash: r.contents_hash };
  const codes = {}; for (const [name, who, body] of [["other district", "district-2", yes], ["state", "state", yes], ["partner", "partner", yes], ["changed contents", "district", { yes: true, contents_hash: "x" }]]) codes[name] = (await e.call(who, "POST", path, body)).status;
  assert.deepEqual(codes, { "other district": 404, state: 403, partner: 403, "changed contents": 409 });
  const both = await Promise.all([e.call("district", "POST", path, yes), e.call("district", "POST", path, yes)]); assert.deepEqual(both.map((x) => x.status), [200, 200]);
  await until("done", async () => (await e.chain(event.chain)).some((x) => x.type === "action.done" && x.data.action === "stock.request"));
  await e.ok("state", "POST", "/api/reply", { action_id: r.action_id, text: "The medicine arrived", key: "c2-2" });
  await until("closed", async () => (await e.chain(event.chain)).some((x) => x.type === "follow_up.closed")); const total = performance.now() - start; await sleep(500);
  const events = await e.chain(event.chain), box = e.outbox();
  console.log(`\n1. Stock-out, from capture to closed. ${Math.round(toAsk)} ms to the request, ${Math.round(total)} ms in all. Refused before the yes: ${JSON.stringify(codes)}`); list(events);
  console.log(`  outbox: ${box.map((x) => `${x.connector} to ${x.to}`).join("; ")}`); assert.equal(box.filter((x) => x.to.startsWith("warehouse@")).length, 1); assert.equal(new Set(box.map((x) => x.key)).size, box.length); assert.ok(box.every((x) => /^(warehouse|district)@Zemebodor\/Belepim$/.test(x.to))); assert.ok(total < 5000);
  await silent(e, "Triavizu", box.length, "2. Silent place, English"); await e.end();
}
async function silent(e, ward, had, title) {
  await e.ok("national", "POST", "/api/clock", { speed: 600 });
  const m = await until("silent-place", async () => (await e.events()).find((x) => x.type === "rule.matched" && x.data.rule === "silent-place" && x.place.endsWith(ward))); await sleep(700);
  const events = (await e.chain(m.chain)).filter((x) => !x.place || x.place === m.place);
  console.log(`\n${title}: ${m.place}`); list(events); const sent = e.outbox().slice(had).filter((x) => x.to.endsWith(ward)); console.log(`  outbox: ${sent.map((x) => `${x.connector} to ${x.to}: ${x.body}`).join("; ")}`); assert.equal(sent.length, 1); return sent[0];
}
async function french() {
  const lines = readFileSync(join(HOME, "core/feed/sample.jsonl"), "utf8").trimEnd().split("\n"), feed = join(fresh(), "feed.jsonl");
  writeFileSync(feed, `${lines.filter((l, i) => { if (!i) return true; const x = JSON.parse(l); return !(x.place.endsWith("Pluarambo") && x.type === "sync.up" && x.at > "2026-07-13T08:30"); }).join("\n")}\n`);
  const e = await engine(fresh(), { ENGINE_FEED: feed }); await e.ok("national", "POST", "/api/mode", { mode: "normal" });
  const sent = await silent(e, "Pluarambo", 0, "3. Silent place, French (a copy of the sample in which Pluarambo falls silent)"); assert.match(sent.body, /Aucune donnée/); await e.end();
}
/** Contract 44 to 46: a child vomits, while a story about medicine is open in the same ward. With the model and without it. */
async function vomiting() {
  for (const think of ["stand-in", "off"]) {
    const e = await engine(fresh(), { ENGINE_THINK: think }); await e.ok("national", "POST", "/api/mode", { mode: "normal" }); await report(e, "c2-5"); await sleep(1500);
    const { event } = await e.ok("supervisor-3", "POST", "/api/capture", { channel: "sms", place: BELOZU, text: "A child vomited half an hour after the medicine and is now very tired.", key: "c2-6" });
    const at = performance.now(), told = await until("the alert", async () => e.outbox().find((x) => /somebody's health/.test(x.body))); const ms = Math.round(performance.now() - at); await sleep(1500);
    assert.equal(told.to, "district@Zemebodor/Belepim"); assert.doesNotMatch(told.body, /vomit|tired/);
    console.log(`\n5. A child vomits, into the open story, model ${think}: the boss is told after ${ms} ms`); list(await e.chain(event.chain)); console.log(`  outbox: ${told.connector} to ${told.to}: ${told.body}`); await e.end();
  }
}
async function killed() {
  const state = fresh(), slow = { ENGINE_CONNECTOR_DELAY_MS: "3000" }; let e = await engine(state, slow); await e.ok("national", "POST", "/api/mode", { mode: "normal" });
  await report(e, "c2-3"); const r = await asked(e); await e.ok("district", "POST", `/api/approvals/${encodeURIComponent(r.id)}`, { yes: true, contents_hash: r.contents_hash });
  await until("in the outbox", async () => e.outbox().some((x) => x.key === r.action_id)); await e.end("SIGKILL");
  e = await engine(state, slow); const u = await asked(e, "unsure"); await sleep(2000);
  assert.equal(e.outbox().filter((x) => x.key === r.action_id).length, 1);
  const done = await e.ok("district", "POST", `/api/approvals/${encodeURIComponent(u.id)}`, { result: "not_arrived" }); assert.equal(done.request.state, "settled");
  const again = await e.ok("district", "POST", `/api/approvals/${encodeURIComponent(u.id)}`, { again: true, contents_hash: u.contents_hash }); assert.equal(again.request.kind, "ask"); assert.equal(again.request.can_answer, true);
  console.log("\n4. Killed (SIGKILL) while the stock request was with the connector, then started again:"); list((await e.chain(r.chain)).filter((x) => [r.action_id, again.request.action_id].includes(x.data.action_id))); console.log("  outbox: this request once"); await e.end();
}
for (const part of [story, french, killed, vomiting]) await part();
console.log("\nAll parts held."); process.exit(0);
