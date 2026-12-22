// The tasks service, with real sign-ins and a stand-in for the file maker, so each kind of trouble can be made to happen. test/tasks-real.mjs uses the real one.
import { after, before, test } from "node:test"; import assert from "node:assert/strict"; import { spawn } from "node:child_process"; import { createServer } from "node:http"; import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
import { token } from "./login.mjs";
const PORT = Number(process.env.PORT ?? 18644), FAKE = 18645, H = "127.0.0.1", BASE = `http://${H}:${PORT}`, dir = mkdtempSync(join(tmpdir(), "hack-tasks-")), T = {}, seen = []; let child, fake, mode = "ok", unsafe = false, now = 0, most = 0;
const tok = (u, t = "HCMDEMO") => T[`${t}/${u}`] ??= token(u, t), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (u, path, b, { method, headers = {}, tenant } = {}) => { const r = await fetch(BASE + path, { redirect: "manual", method: method ?? (b ? "POST" : "GET"), headers: { ...(u ? { authorization: `Bearer ${tok(u, tenant)}` } : {}), ...(b ? { "content-type": "application/json" } : {}), ...headers }, body: b && JSON.stringify(b) }); const t = await r.text(); let j; try { j = JSON.parse(t); } catch {} return { status: r.status, j, t, to: r.headers.get("location"), h: r.headers }; };
const spec = { id: "t", title: "Treated", campaign: "SMC 2026", audience: "internal", filters: [], sections: [{ id: "a", title: "Treated", show: "text", text: "SECRET-WORDS" }] }, make = (o = {}) => ({ kind: "report", format: "pdf", title: "Weekly review", spec, ...o });
const until = async (u, id, ...states) => { for (let i = 0; i < 100; i++) { const { j } = await call(u, `/tasks/${id}`); if (states.includes(j.state)) return j; await sleep(100); } throw new Error("never became " + states); };
const start = async (more = {}) => { child = spawn(process.execPath, [join(import.meta.dirname, "tasks-instance.mjs")], { env: { ...process.env, PORT, DIR: dir, RENDERER: `http://${H}:${FAKE}`, BRIDGE: `http://${H}:${FAKE}`, ...more }, stdio: ["ignore", "pipe", "pipe"] }); let e = ""; child.stderr.on("data", (x) => e += x); await new Promise((ok, no) => { child.stdout.once("data", ok); child.once("exit", () => no(new Error(e))); }); };
const stop = (sig = "SIGKILL") => new Promise((r) => { child.once("exit", r); child.kill(sig); });
before(async () => {
  fake = createServer(async (req, res) => { let b = ""; for await (const x of req) b += x; b = JSON.parse(b); const auth = req.headers.authorization, answer = (s, j) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(j)); };
    if (auth === "Bearer not-a-sign-in") return unsafe ? res.end("%PDF-everything") : answer(403, { error: "no_role" });
    seen.push({ url: req.url, auth, b, app: req.headers["x-app"] }); now++; most = Math.max(most, now); res.on("close", () => now--);
    if (mode === "slow") await sleep(1500); if (mode === "hang") await sleep(15000);
    if (mode === "broken") return answer(500, { error: "render_failed", message: "The file could not be made" }); if (mode === "bad") return answer(400, { error: "bad_spec", message: "Section 1 asks for something we don't have" });
    res.end("%PDF-1.7 made for " + JSON.parse(Buffer.from(auth.split(".")[1], "base64url")).preferred_username); });
  await new Promise((r) => fake.listen(FAKE, H, r)); await start();
});
after(async () => { if (child.exitCode === null) await stop(); fake.closeAllConnections(); fake.close(); rmSync(dir, { recursive: true, force: true }); });

test("a file is made with the person's own token, and only they can see it or open it", async () => {
  const a = await call("district", "/tasks", make({ source: { system: "app", title: "Weekly", url: `${process.env.APP_URL ?? "http://127.0.0.1:8518"}/r/1` } })); assert.equal(a.status, 202); assert.equal(a.j.state === "waiting" || a.j.state === "working", true);
  const d = await until("district", a.j.id, "ready"); assert.equal(seen.at(-1).auth, `Bearer ${tok("district")}`); assert.equal(seen.at(-1).app, "tasks"); assert.equal(d.progress, null); assert.match(d.file.name, /^Weekly-review-\d{4}-\d\d-\d\d\.pdf$/); assert.ok(!JSON.stringify(d).includes("kept/"), "the storage link is in no JSON");
  assert.equal((await call("district", `/tasks/${d.id}/file`)).status, 302);
  for (const [u, tenant] of [["district-2"], ["national"], ["state"], ["district", "HCMOTHER"]]) { for (const [p, o] of [[`/tasks/${d.id}`], [`/tasks/${d.id}/file`], [`/tasks/${d.id}/cancel`, {}], [`/tasks/${d.id}/retry`, {}]]) assert.equal((await call(u, p, o, { tenant })).status, 404, `${tenant ?? ""} ${u} ${p}`); assert.deepEqual((await call(u, "/tasks", undefined, { tenant })).j.tasks, []); }
  assert.equal((await call(null, `/tasks/${d.id}`)).status, 401); assert.match((await call(null, `/tasks/${d.id}/file`, undefined, { headers: { accept: "text/html" } })).to, /8528\/auth\/login\?next=%2Ftasks%2F/);
});
test("the same `once` makes one file; newest first", async () => {
  const [a, b] = [await call("state", "/tasks", make({ once: "x1" })), await call("state", "/tasks", make({ once: "x1" }))]; assert.equal(a.j.id, b.j.id); await until("state", a.j.id, "ready");
  const c = await call("state", "/tasks", make({ title: "Second" })); await until("state", c.j.id, "ready"); assert.deepEqual((await call("state", "/tasks")).j.tasks.map((t) => t.title), ["Second", "Weekly review"]);
});
test("a failed render says what to do, and Try again works", async () => {
  mode = "broken"; const a = (await call("state-2", "/tasks", make())).j; let d = await until("state-2", a.id, "failed"); assert.equal(d.error.code, "failed"); assert.match(d.error.message, /Try again/); assert.equal((await call("state-2", `/tasks/${a.id}/file`)).status, 409);
  mode = "bad"; await call("state-2", `/tasks/${a.id}/retry`, {}); d = await until("state-2", a.id, "failed"); assert.deepEqual(d.error, { code: "bad_report", message: "Section 1 asks for something we don't have" });
  mode = "ok"; assert.equal((await call("state-2", `/tasks/${a.id}/retry`, {})).status, 202); d = await until("state-2", a.id, "ready"); assert.equal(d.error, null);
});
test("two at a time, five for one person, others get a turn, and cancel stops the work", async () => {
  mode = "slow"; most = 0; const ids = []; for (let i = 0; i < 5; i++) ids.push((await call("analyst", "/tasks", make({ title: `n${i}` }))).j.id); const six = await call("analyst", "/tasks", make()); assert.equal(six.status, 429); assert.equal(six.j.error.code, "too_many");
  const other = (await call("national", "/tasks", make())).j.id; assert.equal((await call("analyst", `/tasks/${ids[4]}/cancel`, {})).j.state, "cancelled"); assert.equal((await call("analyst", `/tasks/${ids[0]}/cancel`, {})).j.state, "cancelled");
  await until("national", other, "ready"); assert.ok((await call("analyst", "/tasks")).j.tasks.some((t) => t.state !== "ready" && t.state !== "cancelled"), "the other person didn't wait for all of them");
  for (const id of ids.slice(1, 4)) await until("analyst", id, "ready"); assert.equal((await call("analyst", `/tasks/${ids[0]}`)).j.state, "cancelled"); assert.ok(most <= 2, `${most} at once`); mode = "ok";
});
test("live updates reach the person, and nobody else", async () => {
  const listen = async (u) => { const c = new AbortController(), r = await fetch(`${BASE}/tasks/events`, { headers: { authorization: `Bearer ${tok(u)}` }, signal: c.signal }), got = { text: "", stop: () => c.abort() }; (async () => { try { for await (const x of r.body) got.text += Buffer.from(x); } catch {} })(); return got; };
  const [a, b] = [await listen("supervisor"), await listen("district")]; await sleep(200); const before = b.text; const id = (await call("supervisor", "/tasks", make({ title: "Live one" }))).j.id; await until("supervisor", id, "ready"); await sleep(100);
  assert.match(a.text, /^event: tasks\n/); assert.deepEqual([...a.text.matchAll(/"state":"(\w+)","step":("[^"]*"|null)/g)].map((m) => m[1]).filter((x, i, l) => x !== l[i - 1]), ["waiting", "working", "ready"]); assert.equal(b.text, before); a.stop(); b.stop();
});
test("making needs a token; a cookie needs the right page; partners make nothing from Superset", async () => {
  const c = { cookie: "hcm_storage_8528=x" }; assert.equal((await call(null, "/tasks", make(), { headers: c })).status, 401);
  assert.equal((await call("district", "/tasks", make(), { headers: { origin: process.env.OPEN_DATA_URL ?? "http://127.0.0.1:8510" } })).status, 403);
  for (const o of [{ source: { system: "superset", title: "x" } }, { spec: undefined, draft: "a".repeat(40) }, { source: { system: "SuperSet" } }]) { const r = await call("partner", "/tasks", make(o)); assert.equal(r.status, 403); assert.equal(r.j.error.code, "no_access"); }
  const p = await call("partner", "/tasks", make({ source: { system: "app", title: "mine" } })); assert.equal(p.status, 202); await until("partner", p.j.id, "ready");
  const pub = await call("partner", "/tasks", make({ source: { system: "app", title: "public name", url: "https://reports.example.test/superset/superset/dashboard/7/" } })); assert.equal(pub.status, 202, "a named public address, over https"); await until("partner", pub.j.id, "ready");
  for (const o of [{ format: "exe" }, { kind: "x" }, { spec: undefined }, { title: "" }, { draft: "../x" }, { source: { url: "http://evil.example/" } }, { source: { url: "javascript:alert(1)" } }, { source: { url: "http://reports.example.test/" } }, { source: { url: "https://reports.example.test.evil.example/" } }, { source: { url: "https://reports.example.test:444/" } }]) assert.equal((await call("district", "/tasks", make(o))).status, 400, JSON.stringify(o));
});
test("a draft goes to the bridge, with the person's token and their edits", async () => { const id = "b".repeat(40), t = (await call("district", "/tasks", make({ draft: id }))).j; await until("district", t.id, "ready"); assert.equal(seen.at(-1).url, `/api/drafts/${id}/file`); assert.equal(seen.at(-1).auth, `Bearer ${tok("district")}`); assert.equal(seen.at(-1).b.spec.title, "Treated"); });
test("nothing on disk or in the log holds a sign-in, and the files are private", () => { for (const f of readdirSync(join(dir, "tasks"))) { const p = join(dir, "tasks", f), t = readFileSync(p, "utf8"); assert.equal(statSync(p).mode & 0o077, 0); for (const k of Object.values(T)) assert.ok(!t.includes(k.slice(-40))); assert.doesNotMatch(t, /Bearer|eyJ/); } assert.doesNotMatch(readFileSync(join(dir, "log.jsonl"), "utf8"), /SECRET-WORDS|Bearer|eyJ/); });
test("a restart in the middle: nothing hangs, waiting and working both say why, and Try again works", async () => {
  mode = "hang"; const ids = []; for (const t of ["one", "two", "three"]) ids.push((await call("district", "/tasks", make({ title: t }))).j.id); await until("district", ids[1], "working"); await stop(); mode = "ok"; await start();
  const s = []; for (const id of ids) s.push((await call("district", `/tasks/${id}`)).j); assert.deepEqual(s.map((x) => [x.state, x.error.code]), [["failed", "interrupted"], ["failed", "interrupted"], ["failed", "sign_in_again"]]);
  await call("district", `/tasks/${ids[2]}/retry`, {}); await until("district", ids[2], "ready");
});
test("a renderer that doesn't check who is asking gets no work", async () => {
  await stop(); unsafe = true; await start(); const n = seen.length, t = (await call("district", "/tasks", make())).j, d = await until("district", t.id, "failed"); assert.equal(d.error.code, "renderer_not_safe"); assert.equal(seen.length, n, "the person's token was never sent"); unsafe = false;
});
test("an expired file is deleted, says so, and can be made again", async () => {
  await stop(); await start({ FILE_MS: "1500" }); const t = (await call("state", "/tasks", make({ title: "Short" }))).j; await until("state", t.id, "ready"); assert.equal((await call("state", `/tasks/${t.id}/file`)).status, 302); const d = await until("state", t.id, "expired"); assert.equal(d.file, null); assert.equal(d.can.retry, true);
  assert.equal((await call("state", "/kept-count")).j.n, 0); assert.equal((await call("state", `/tasks/${t.id}/file`)).status, 410); await call("state", `/tasks/${t.id}/retry`, {}); await until("state", t.id, "ready");
});
test("a finished file can be deleted by its owner only, wholly, and still counts for the day", async () => {
  await stop(); mode = "ok"; await start(); const kept = async () => (await call("state", "/kept-count")).j.n, t = (await call("state", "/tasks", make({ title: "Private-title", once: "del-1" }))).j, d = await until("state", t.id, "ready"), before = await kept();
  assert.equal(d.can.delete, true); assert.equal((await call("national", `/tasks/${t.id}/delete`, {})).status, 404); assert.equal((await call(null, `/tasks/${t.id}/delete`, {})).status, 401); assert.equal(await kept(), before);
  assert.deepEqual((await call("state", `/tasks/${t.id}/delete`, {})).j, { deleted: t.id }); assert.equal(await kept(), before - 1);
  for (const [p, b] of [["", undefined], ["/file", undefined], ["/retry", {}], ["/delete", {}]]) assert.equal((await call("state", `/tasks/${t.id}${p}`, b)).status, 404, p); assert.ok(!(await call("state", "/tasks")).j.tasks.some((x) => x.id === t.id));
  const left = readFileSync(join(dir, "tasks", `${t.id}.json`), "utf8"); assert.doesNotMatch(left, /Private-title|SECRET-WORDS/); assert.equal(JSON.parse(left).starts.length, 1);
  const again = (await call("state", "/tasks", make({ once: "del-1" }))).j; assert.notEqual(again.id, t.id); await until("state", again.id, "ready"); await stop(); await start(); assert.equal((await call("state", `/tasks/${t.id}`)).status, 404, "still gone after a restart");
});
test("long work says so, can't be deleted meanwhile, and stops at the limit with a clear reason", async () => {
  await stop(); await start({ SLOW: "0.4", SECONDS: "3" }); mode = "slow"; const a = (await call("state", "/tasks", make())).j; assert.equal((await call("state", `/tasks/${a.id}/delete`, {})).status, 409); await sleep(1000); const w = (await call("state", `/tasks/${a.id}`)).j; assert.equal(w.state, "working"); assert.match(w.step, /^Still working/); assert.equal((await until("state", a.id, "ready")).step, null);
  mode = "hang"; const b = (await call("state", "/tasks", make())).j; assert.equal((await until("state", b.id, "failed")).error.code, "too_slow"); mode = "ok";
});
