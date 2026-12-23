// A power cut takes what had not reached the disk: the end of SQLite's -wal file after the last write that waited. Here it is cut off, commit by commit.
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { start } from "../engine.mjs";
import { OWN_STEPS, openLog } from "../log.mjs";
import { pick } from "./port.mjs";

const HOME = "Zemebodor/Belepim/Belozu", wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Where each commit in a -wal file ends: a frame that names the size of the database, with the salt of the present round. */
function commits(wal) {
  if (wal.length < 32) return [];
  const page = wal.readUInt32BE(8), salt = wal.subarray(16, 24), out = [];
  for (let at = 32; at + 24 + page <= wal.length && wal.subarray(at + 8, at + 16).equals(salt); at += 24 + page) if (wal.readUInt32BE(at + 4)) out.push(at + 24 + page);
  return out;
}
const lines = (file) => existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
/** The log in `from` as it can look after a power cut: every possible end from the last write that waited on. -> [{ dir, events }] */
function cuts(from, box) {
  const wal = readFileSync(join(from, "log.db-wal")), out = [], ends = [32, ...commits(wal)];
  for (let i = ends.length - 1; i >= 0; i--) {
    const dir = join(box, `cut-${out.length}`); mkdirSync(dir); for (const f of ["log.db", "page.key"]) copyFileSync(join(from, f), join(dir, f)); if (existsSync(join(from, "outbox.jsonl"))) copyFileSync(join(from, "outbox.jsonl"), join(dir, "outbox.jsonl"));
    writeFileSync(join(dir, "log.db-wal"), wal.subarray(0, ends[i]));
    const log = openLog(join(dir, "log.db")), events = []; for (let after = 0, p; (p = log.read({ after, limit: 5000 })).length; after = p.at(-1).seq) events.push(...p);
    const whole = log.verify(); log.close(); assert.deepEqual(whole, { ok: true, events: events.length });
    out.push({ dir, events }); if (!OWN_STEPS.has(events.at(-1).type)) return out; // older ones can't be lost: this one waited, and took everything before it along
  }
  return out;
}

test("after a power cut every confirmed report is there, nothing was sent that the log doesn't know, and the engine goes on", async (t) => {
  process.env.ENGINE_THINK = "stand-in"; process.env.ENGINE_CONNECTOR_DELAY_MS = "120"; // time to look between "started" and "done"
  t.after(() => { delete process.env.ENGINE_CONNECTOR_DELAY_MS; }); const box = mkdtempSync(join(tmpdir(), "engine-cut-")), engines = []; t.after(async () => { for (const e of engines) await e.stop(); rmSync(box, { recursive: true, force: true }); });
  const begin = async (state) => { const port = await pick(), e = await start({ port, state, say() {} }), B = `http://127.0.0.1:${port}`; engines.push(e);
    const post = (path, body, cookie) => fetch(B + path, { method: "POST", headers: { origin: B, "content-type": "application/json", connection: "close", ...(cookie && { cookie }) }, body: JSON.stringify(body) }), as = async (person) => (await post("/api/sign-in", { person })).headers.get("set-cookie").split(";")[0];
    return { e, post, as }; };
  const state = join(box, "state"), { e, post, as } = await begin(state), boss = await as("supervisor-3"); assert.equal((await post("/api/mode", { mode: "normal" }, await as("national"))).status, 200); await e.core.subscriptions.idle(60_000);
  const confirmed = [], shots = []; let busy = true;
  const shoot = () => { const dir = join(box, `shot-${shots.length}`); mkdirSync(dir); for (const f of ["log.db", "log.db-wal", "page.key", "outbox.jsonl"]) if (existsSync(join(state, f))) copyFileSync(join(state, f), join(dir, f)); shots.push({ dir, confirmed: [...confirmed] }); }; // in one go, so it is one moment
  const camera = (async () => { while (busy && shots.length < 40) { shoot(); await wait(20 + Math.random() * 60); } })();
  for (const [i, text] of ["SPAQ is finished here", "a boy has fever and is vomiting", "Amina is lying on the floor", "no more medicine, a girl is vomiting", "SPAQ is finished here again", "the box is empty"].entries()) {
    const r = await post("/api/capture", { channel: "sms", place: HOME, text, key: `k${i}` }, boss); assert.equal(r.status, 202); confirmed.push((await r.json()).event.id); await wait(150); }
  await wait(1500); busy = false; await camera;
  let seen = 0, lost = 0; const again = [];
  for (const [n, shot] of shots.entries()) {
    const sub = join(box, `cuts-${n}`); mkdirSync(sub); const all = cuts(shot.dir, sub), had = Math.max(...all.map((c) => c.events.length));
    for (const { dir, events } of all) { seen++; if (events.length < had) { lost++; again.push({ dir, confirmed: shot.confirmed }); }
      const ids = new Set(events.map((x) => x.id)), started = new Set(events.filter((x) => x.type === "action.started").map((x) => x.data.action_id));
      for (const id of shot.confirmed) assert.ok(ids.has(id), "a report was confirmed and is gone");
      for (const o of lines(join(dir, "outbox.jsonl"))) assert.ok(started.has(o.action_id), "something was sent that the log doesn't know");
      for (const x of events) for (const c of x.causes) assert.ok(ids.has(c), `${x.type} without its reason`); }
  }
  t.diagnostic(`${shots.length} moments, ${seen} possible ends, ${lost} of them with own steps missing`); assert.ok(seen >= 50, `${seen} ends`); assert.ok(lost >= 5, `only ${lost} with something missing`);
  for (const { dir, confirmed: ids } of Array.from({ length: 5 }, (_, i) => again[Math.floor(i * again.length / 5)])) { // begin again where something is missing
    const { e: f } = await begin(dir), end = Date.now() + 40_000, told = (id) => f.core.read({ chain: id, limit: 1000 }).some((x) => ["action.started", "action.asked", "action.logged_only", "rule.skipped"].includes(x.type));
    while (!ids.every(told)) { assert.ok(Date.now() < end, `a report without an outcome after the restart: ${ids.filter((x) => !told(x)).map((x) => f.core.get(x).data.text)}`); await wait(100); }
    await f.core.subscriptions.idle(60_000); await wait(1000); const sent = lines(join(dir, "outbox.jsonl")).map((o) => o.action_id); assert.equal(new Set(sent).size, sent.length, "something was sent twice"); assert.equal(f.core.log.verify().ok, true);
  }
});
