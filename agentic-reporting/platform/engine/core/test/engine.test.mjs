// Start-up and trouble: a damaged log, no room on the disk, a second engine, other prepared data.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { start } from "../engine.mjs";
import { pick } from "./port.mjs";

let BASE;
const sample = new URL("../feed/sample.jsonl", import.meta.url).pathname;
const folder = (t) => { const d = mkdtempSync(join(tmpdir(), "engine-")); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
const go = async (state, more) => start({ port: await next(), state, speed: 0, at: "2026-07-03T09:00:00Z", say() {}, ...more });
const next = async () => { const port = await pick(); BASE = `http://127.0.0.1:${port}`; return port; };
const post = async (path, body, cookie) => fetch(BASE + path, { method: "POST", headers: { origin: BASE, "content-type": "application/json", ...(cookie && { cookie }) }, body: JSON.stringify(body) });
const district = async () => (await post("/api/sign-in", { person: "district" })).headers.get("set-cookie").split(";")[0];
const sms = (key) => ({ channel: "sms", place: "Zemebodor/Belepim/Belozu", text: "none left", key });

test("no room: a message is refused with 503 and never called received, reading still works, and it recovers", async (t) => {
  let bytes = 1e12; const e = await go(folder(t), { freeSpace: () => bytes }); t.after(() => e.stop()); const c = await district();
  assert.equal((await post("/api/capture", sms("1"), c)).status, 202); bytes = 1e6; await new Promise((r) => setTimeout(r, 1200));
  const r = await post("/api/capture", sms("2"), c); assert.equal(r.status, 503); assert.match((await r.json()).error.text, /Nothing was received/); assert.equal((await fetch(`${BASE}/api/events`, { headers: { cookie: c } })).status, 200);
  const h = await (await fetch(`${BASE}/health`)).json(); assert.equal(h.ok, false); assert.match(h.reason, /500 MB/);
  bytes = 1e12; await new Promise((r) => setTimeout(r, 1200)); assert.equal((await post("/api/capture", sms("2"), c)).status, 202);
});
test("room again, but the engine still waits for a person: /health stays red and says so, also after a restart", async (t) => {
  let bytes = 1e12; const d = folder(t), health = async () => (await fetch(`${BASE}/health`)).json(), pause = () => new Promise((r) => setTimeout(r, 1300)); let e = await go(d, { freeSpace: () => bytes }); t.after(() => e.stop());
  assert.equal((await health()).ok, true); bytes = 1e6; await pause(); bytes = 1e12; await pause();
  for (const again of [false, true]) {
    if (again) { await e.stop(); e = await go(d); }
    const h = await health(); assert.equal(h.ok, false); assert.equal(h.mode, "stopped"); assert.match(h.reason, /until a person sets its mode again/);
    const c = await district(); assert.match((await (await post("/api/capture", sms(`h${again}`), c)).json()).warning, /stopped itself/); assert.match((await (await fetch(`${BASE}/api/status`, { headers: { cookie: c } })).json()).mode.reason, /500 MB/);
  }
  const n = (await post("/api/sign-in", { person: "national" })).headers.get("set-cookie").split(";")[0];
  assert.equal((await post("/api/mode", { mode: "log_only" }, n)).status, 200); assert.equal((await health()).ok, true);
  assert.equal((await post("/api/mode", { mode: "stopped" }, n)).status, 200); const h = await health(); assert.deepEqual([h.ok, h.mode], [true, "stopped"], "a person's own stop is no fault");
});
test("a damaged log: it is said everywhere, reading and capture go on; a second engine isn't let in", async (t) => {
  const d = folder(t); let e = await go(d); await assert.rejects(go(d), /already running/); await e.stop();
  const raw = new DatabaseSync(join(d, "log.db")); raw.exec("DROP TRIGGER events_no_update; UPDATE events SET body = json_set(body, '$.data.count', 999) WHERE seq = 12"); raw.close();
  e = await go(d); t.after(() => e.stop()); const c = await district();
  const r = await post("/api/capture", sms("1"), c); assert.equal(r.status, 202); assert.match((await r.json()).warning, /nobody will act/);
  const s = await (await fetch(`${BASE}/api/status`, { headers: { cookie: c } })).json(); assert.equal(s.log.ok, false); assert.match(s.log.reason, /damaged/); assert.equal((await (await fetch(`${BASE}/health`)).json()).ok, false);
});
test("other prepared data than before begins a new run instead of mixing", async (t) => {
  const d = folder(t); let e = await go(d, { feedFile: sample }); await e.stop();
  const other = join(d, "other.jsonl"); writeFileSync(other, readFileSync(sample, "utf8").split("\n").filter((l) => !l.includes("Kelerizu/Novadri/Sarimbo\",\"stand")).join("\n"));
  e = await go(d, { feedFile: other }); t.after(() => e.stop()); assert.equal(e.core.now().run, 2); assert.equal(e.core.now().at, "2026-07-03T09:00:00.000Z"); assert.equal(e.core.parts.feeder.state().ok, true);
  assert.equal(e.core.read({ run: 2, limit: 5000 }).filter((x) => x.place?.endsWith("Sarimbo")).length, 0);
});
