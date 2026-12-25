import test from "node:test";
import assert from "node:assert/strict";
import { Book, Feed, QUIET_MS } from "../public/js/feed.js";

const e = (id, chain = "c", type = "report.received") => ({ id, chain, type, data: {} });
class Source { static all = []; constructor(url) { this.url = url; this.on = {}; this.closed = false; Source.all.push(this); } addEventListener(t, f) { this.on[t] = f; } close() { this.closed = true; } send(t, data, id = "") { this.on[t]({ data: JSON.stringify(data), lastEventId: id }); } }
/** A feed with a clock and timers that move only when told. */
function rig(answers = {}) {
  Source.all = [];
  let now = 1000, timers = [], n = 0; const said = [], asked = [];
  const load = async (path) => { asked.push(path); const a = answers[path.split("?")[0]]; if (a instanceof Error) throw a; return structuredClone(a ?? {}); };
  const feed = new Feed({ load, Source, now: () => now, later: (work, ms) => { timers.push({ id: ++n, at: now + ms, work }); return n; }, cancel: (id) => { timers = timers.filter((t) => t.id !== id); } });
  for (const t of ["stories", "status", "link", "signed-out"]) feed.addEventListener(t, () => said.push(t));
  const go = (ms) => { const end = now + ms; for (;;) { const t = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0]; if (!t) break; timers = timers.filter((x) => x !== t); now = t.at; t.work(); } now = end; };
  return { feed, said, asked, go, last: () => Source.all.at(-1), settle: () => new Promise((r) => setImmediate(r)) };
}
const START = { "/api/status": { run: "r1" }, "/api/stories": { stories: [{ chain: "c", events: [e("c"), e("b")] }], next: "k2" }, "/api/me": {} };

test("the same event twice counts once; counts alone are no story", () => {
  const b = new Book(); assert.equal(b.take(e("c")), true); assert.equal(b.take(e("c")), false); assert.equal(b.take(e("s", "s", "sync.up")), false); assert.equal(b.stories.size, 1);
});
test("an event with several causes stands in every story it joins", () => {
  const b = new Book(); b.take(e("c")); b.take(e("d", "d")); b.take({ ...e("j", "c", "rule.skipped"), causes: ["c", "d"] });
  assert.deepEqual([...b.stories].map(([k, l]) => [k, l.map((x) => x.id)]), [["c", ["c", "j"]], ["d", ["d", "j"]]]);
});
test("after a lost connection it continues at the cursor, without gaps or doubles", async () => {
  const r = rig(START); await r.feed.start();
  assert.match(r.last().url, /after=k2$/);
  r.last().send("log", e("d"), "k3"); assert.equal(r.feed.connected, true);
  const old = r.last(); old.onerror(); assert.equal(r.feed.connected, false); assert.equal(r.feed.lostAt, 1000); assert.equal(old.closed, true);
  old.on.log({ data: JSON.stringify(e("ghost")), lastEventId: "k9" });
  await r.settle(); r.go(1000);
  assert.match(r.last().url, /after=k3$/); assert.notEqual(r.last(), old);
  r.last().send("log", e("d"), "k3"); r.last().send("log", e("f"), "k4");
  assert.deepEqual(r.feed.book.stories.get("c").map((x) => x.id), ["c", "b", "d", "f"]);
  assert.equal(r.feed.connected, true); assert.equal(r.feed.lostAt, null);
});
test("a connection that hangs silently is lost as well, and tries go on", async () => {
  const r = rig(START); await r.feed.start(); r.last().send("status", { run: "r1" });
  r.go(QUIET_MS - 2000); assert.equal(r.feed.connected, true); r.go(4000); assert.equal(r.feed.connected, false);
  const before = Source.all.length; r.go(60000); assert.ok(Source.all.length > before);
});
test("a server that isn't there at the start is tried again", async () => {
  const answers = { ...START, "/api/status": Object.assign(new Error("x"), { status: 0 }) }, r = rig(answers); await r.feed.start();
  assert.equal(r.feed.connected, false); assert.ok(r.feed.lostAt); answers["/api/status"] = START["/api/status"]; await r.settle(); r.go(1000); await r.settle(); assert.equal(r.feed.loaded, true); assert.equal(Source.all.length, 1);
});
test("a new run throws the old stories away", async () => {
  const answers = { ...START }, r = rig(answers); await r.feed.start(); answers["/api/stories"] = { stories: [], next: "n1" }; answers["/api/status"] = { run: "r2" };
  r.last().send("status", { run: "r2" }); await r.settle(); assert.equal(r.feed.book.stories.size, 0); assert.match(r.last().url, /after=n1$/); assert.equal(r.feed.status.run, "r2");
});
test("no longer signed in: it says so and stops trying", async () => {
  const answers = { ...START }, r = rig(answers); await r.feed.start(); answers["/api/me"] = Object.assign(new Error("x"), { status: 401 });
  r.last().onerror(); await r.settle(); assert.ok(r.said.includes("signed-out")); const n = Source.all.length; r.go(60000); assert.equal(Source.all.length, n);
});
test("a story that began with a count gets its beginning once", async () => {
  const answers = { ...START, "/api/chain/h": { events: [e("h", "h", "clock.hour"), e("m", "h", "rule.matched")] } }, r = rig(answers); await r.feed.start();
  r.last().send("log", e("m", "h", "rule.matched"), "k3"); r.last().send("log", e("z", "h", "action.done"), "k4"); await r.settle();
  assert.deepEqual(r.feed.book.stories.get("h").map((x) => x.id), ["h", "m", "z"]); assert.equal(r.asked.filter((p) => p.startsWith("/api/chain/")).length, 1);
});
test("what this person hasn't read is fetched when it changes, and stays when it can't be", async () => {
  const answers = { ...START, "/api/status": { run: "r1", unseen_reports: 1 }, "/api/unseen": { items: [{ why: "unclear", event: e("y", "c", "reply.received") }, { why: "nobody", event: e("c") }] } }, { feed, asked, last, settle } = rig(answers), times = () => asked.filter((x) => x === "/api/unseen").length;
  await feed.start(); await settle(); assert.deepEqual(feed.answers().map((x) => x.event.id), ["y"]); assert.equal(feed.answers("c").length, 1); assert.equal(feed.answers("d").length, 0);
  answers["/api/unseen"] = new Error("away"); last().send("log", e("z", "c", "report.seen"), "k3"); last().send("status", { run: "r1", unseen_reports: 1 }); await settle(); assert.deepEqual(feed.answers().map((x) => x.event.id), ["y"], "a failed fetch takes nothing away");
  last().send("status", { run: "r1", unseen_reports: 0 }); await settle(); assert.deepEqual(feed.unread, []); const n = times(); last().send("status", { run: "r1", unseen_reports: 0 }); await settle(); assert.equal(times(), n);
});
