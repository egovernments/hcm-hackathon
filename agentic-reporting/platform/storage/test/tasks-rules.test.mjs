// Files that are made in the background (lib/tasks.mjs): whose they are, whose sign-in makes them, and when they go. Runs without any service (test/standin.mjs).
// The same with real sign-ins is in test/tasks.test.mjs, which needs Keycloak.
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { copy } from "./standin.mjs";

let S, T, maker, seen = [], mode = "ok"; const PORT = 8542, DAY = 86400_000, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = (who, path, json, o) => S.call(PORT, who, path, { json, ...o });
const spec = { title: "Treated", sections: [{ id: "a", text: "SECRET-WORDS" }] }, make = (o = {}) => ({ kind: "report", format: "pdf", title: "Weekly review", spec, ...o });
const until = async (who, id, ...states) => { for (let i = 0; i < 300; i++) { const { j } = await call(who, `/tasks/${id}`); if (states.includes(j.state)) return j; await sleep(10); } throw new Error(`never became ${states}`); };
const made = async (who, o) => { const r = await call(who, "/tasks", make(o)); assert.equal(r.status, 202, r.text); return until(who, r.j.id, "ready"); };
const stored = (id) => [...T.store.keys()].filter((k) => k.includes(id)), opened = () => S.lines(`storage/state/${readdirSync(S.at("storage/state")).find((f) => f.startsWith("opened-"))}`);
const later = async (ms, fn) => { const real = Date.now; Date.now = () => real() + ms; try { return await fn(); } finally { Date.now = real; } };
before(async () => {
  maker = createServer(async (req, res) => { let b = ""; for await (const x of req) b += x; const auth = req.headers.authorization; if (auth === "Bearer not-a-sign-in") { res.writeHead(mode === "unsafe" ? 200 : 403); return res.end("%PDF"); }
    seen.push({ url: req.url, auth, b: JSON.parse(b) }); const say = (status, j) => { res.writeHead(status); res.end(JSON.stringify(j)); };
    while (mode === "slow") await sleep(5); // until the test says go on
    if (mode === "hang") return; if (mode === "broken") return say(500, { error: "x", message: "a stack trace" }); if (mode === "bad") return say(400, { message: "Section 1 can't be read" }); if (mode === "closed") return say(403, { message: "Not for you" }); if (mode === "page") return res.end("<html>"); res.end("%PDF-1.7"); });
  await new Promise((r) => maker.listen(0, "127.0.0.1", r)); const at = `http://127.0.0.1:${maker.address().port}`;
  S = await copy(); T = S.T; await S.start("storage/server.mjs", { RENDERER: at, BRIDGE: at, REHEARSAL: "yes", SOURCES: "reports.example.test" });
});
beforeEach(() => { mode = "ok"; seen.length = 0; T.away = false; T.audience = ["storage", "bridge"]; });
after(async () => { maker.closeAllConnections(); maker.close(); await S.stop(); });
/** The class by itself, for what a running service does only after days or a restart. */
const alone = async (o = {}) => { const { Tasks } = await import(S.at("storage/lib/tasks.mjs")); return new Tasks({ dir: mkdtempSync(join(S.dir, "tasks-")), log: () => {}, address: "http://x", store: { put: async () => {}, remove: async () => {}, link: async () => "" }, makers: { report: async () => Buffer.from("%PDF") }, ...o }); };
const person = async (name) => { const { person } = await import(S.at("storage/lib/signin.mjs")), s = T.signedIn(name); return { who: { ...person(s.person), owner: `${s.person.tenant}:${s.person.sub}` }, signIn: async () => s }; };

test("the file is made with the person's own sign-in", async () => { const d = await made("district"); assert.equal(seen.length, 1); assert.equal(seen[0].auth, `Bearer ${T.signedIn("district").token}`); assert.match(d.file.name, /^Weekly-review-\d{4}-\d\d-\d\d\.pdf$/); assert.ok(!JSON.stringify(d).includes("signed:"), "the store's link is in no answer"); });
test("only the owner can see, open, cancel, repeat or delete it; everybody else hears that there is none", async () => {
  const d = await made("district"), open = await call("district", `/tasks/${d.id}/file`); assert.equal(open.status, 302); assert.match(open.to, new RegExp(d.id)); assert.equal(T.signed.at(-1).seconds, 60); T.signed.length = 0;
  for (const who of ["national", "state", "partner", "HCMOTHER/national"]) { for (const [p, json] of [["", undefined], ["/file", undefined], ["/cancel", {}], ["/retry", {}], ["/delete", {}]]) assert.equal((await call(who, `/tasks/${d.id}${p}`, json)).status, 404, `${who} ${p}`); assert.ok(!(await call(who, "/tasks")).j.tasks.some((t) => t.id === d.id)); }
  assert.equal((await call(null, `/tasks/${d.id}`)).status, 401); assert.equal(T.signed.length, 0); assert.equal(stored(d.id).length, 1); assert.ok(opened().some((l) => l.person === "HCMDEMO.national" && l.thing === d.id && l.refused));
});
test("a username that somebody else has now doesn't bring the old person's files", async () => { const { who } = await person("state"), tasks = await alone(), t = tasks.add(who, make(), (await person("state")).signIn); assert.throws(() => tasks.mine({ ...who, owner: "HCMDEMO:another-sub" }, t.id), { status: 404 }); assert.match(t.owner, /^HCMDEMO:sub-/); });
test("a file closes when its owner may see less than on the day it was made", async () => {
  const d = await made("state-2"), was = T.people["state-2"], may = async () => (await call("state-2", `/tasks/${d.id}/file`)).status; assert.equal(await may(), 302);
  for (const [now, why] of [[[["state"], ["Zemebodor"]], "another state"], [[["district"], ["Kelerizu/Belepim"]], "a smaller place"], [[["partner"], ["Kelerizu"]], "a partner"], [[["admin"], []], "no reports"]]) { T.people["state-2"] = now; assert.equal(await may(), 403, why); }
  T.people["state-2"] = [["national"], ["*"]]; assert.equal(await may(), 403, "every place, but no distributors any more"); T.people["state-2"] = [["analyst"], ["Kelerizu"]]; assert.equal(await may(), 302, "another role that sees as much"); T.people["state-2"] = was;
  const back = S.policy((t) => t.replace("    hidden: [exact_places, visit_numbers, callers]", "    hidden: [exact_places, visit_numbers, callers, refusals_referrals_deaths]")); try { assert.equal(await may(), 403, "a group of figures that is closed now"); } finally { back(); } assert.equal(await may(), 302);
});
test("a campaign the person no longer works on closes its files, and so does the partner version", async () => { const { who, signIn } = await person("state"), tasks = await alone(), t = tasks.add(who, make(), signIn); for (let i = 0; i < 100 && t.state !== "ready"; i++) await sleep(5); await tasks.open(who, t.id); await assert.rejects(tasks.open({ ...who, campaigns: who.campaigns.slice(1) }, t.id), { status: 403 }); await assert.rejects(tasks.open({ ...who, version: "partner" }, t.id), { status: 403 }, "a partner, even with the same figures"); });
test("making needs a token for this; a page's cookie can look and cancel, from our own pages only", async () => {
  const c = { cookie: true, headers: { origin: S.address(8517, PORT) } }; assert.equal((await call("state", "/tasks", make(), c)).code, "server_only"); assert.equal((await call("state", "/tasks", undefined, { cookie: true })).status, 200);
  const d = await made("state"); assert.equal((await call("state", `/tasks/${d.id}/delete`, {}, { cookie: true })).status, 403, "no page named"); assert.equal((await call("state", `/tasks/${d.id}/delete`, {}, { cookie: true, headers: { origin: S.address(9999, PORT) } })).status, 403); assert.equal((await call("state", `/tasks/${d.id}/delete`, {}, c)).status, 200);
  T.audience = ["storage"]; assert.equal((await call("state", "/tasks", make())).code, "wrong_sign_in"); assert.equal(seen.length, 1);
});
test("roles: an administrator makes nothing, and a partner nothing from a dashboard", async () => {
  assert.ok([403].includes((await call("admin", "/tasks", make())).status));
  for (const o of [{ source: { system: "SuperSet" } }, { draft: "a".repeat(40) }]) assert.equal((await call("partner", "/tasks", make(o))).code, "no_access"); assert.equal(seen.length, 0); await made("partner", { source: { system: "app" } });
  const back = S.policy((t) => t.replace(/(label: Download as Excel\n    who: \[national, state, )district, /, "$1")); try { assert.equal((await call("district", "/tasks", make({ format: "xlsx" }))).status, 403); await made("district"); } finally { back(); }
});
test("what is asked for is checked, and a source is one of our own addresses", async () => {
  for (const o of [{ kind: "x" }, { kind: "constructor" }, { format: "exe" }, { title: " " }, { title: "a".repeat(201) }, { spec: undefined }, { spec: { sections: [] } }, { spec: { sections: Array.from({ length: 41 }, () => ({})) } }, { draft: "../x" }, { once: "" }]) assert.equal((await call("state", "/tasks", make(o))).status, 400, JSON.stringify(o).slice(0, 60));
  const from = async (url) => (await call("state", "/tasks", make({ source: { url }, once: "source" }))).status;
  for (const u of ["http://evil.example/", "javascript:alert(1)", "http://reports.example.test/", "https://reports.example.test.evil.example/", "https://reports.example.test:444/", "nonsense"]) assert.equal(await from(u), 400, u); for (const u of ["https://reports.example.test/superset/", `${S.address(8518, PORT)}/r/1`]) assert.equal(await from(u), 202, u);
});
test("a draft goes to the bridge with the person's sign-in", async () => { const id = "b".repeat(40); await made("state", { draft: id }); assert.equal(seen[0].url, `/api/drafts/${id}/file`); assert.equal(seen[0].auth, `Bearer ${T.signedIn("state").token}`); });
test("the same `once` makes one file for that person, and nothing for somebody else", async () => { const id = async (who) => (await call(who, "/tasks", make({ once: "monday" }))).j.id, a = await id("state"); assert.equal(await id("state"), a); assert.notEqual(await id("analyst"), a); await until("state", a, "ready"); });
test("two at a time, five for one person, and nobody takes a second place while somebody waits for a first", async () => {
  const a = await person("supervisor"), b = await person("national"), held = [], tasks = await alone({ makers: { report: ({ task }) => new Promise((go) => held.push({ owner: task.owner, go: () => go(Buffer.from("%PDF")) })) } }), reach = async (n) => { for (let i = 0; i < 200 && held.length < n; i++) await sleep(5); await sleep(20); assert.equal(held.length, n); };
  for (let i = 0; i < 5; i++) tasks.add(a.who, make(), a.signIn); assert.throws(() => tasks.add(a.who, make(), a.signIn), { status: 429, code: "too_many" }); tasks.add(b.who, make(), b.signIn);
  await reach(2); held[0].go(); await reach(3); assert.equal(held[2].owner, b.who.owner, "they came last, and are next"); held[1].go(); await reach(4); assert.equal(held[3].owner, a.who.owner); assert.equal((await alone()).perPerson, 5);
});
test("forty in a day, and a deleted file still counts", async () => { const { who, signIn } = await person("state"), tasks = await alone({ perDay: 2 }); for (let i = 0; i < 2; i++) { const t = tasks.add(who, make(), signIn); for (let n = 0; n < 100 && t.state !== "ready"; n++) await sleep(5); await tasks.delete(who, t.id); } assert.throws(() => tasks.add(who, make(), signIn), { status: 429 }); assert.equal((await alone()).perDay, 40); await later(DAY + 1000, () => tasks.add(who, make(), signIn)); });
test("a cancelled file is stopped and never kept", async () => { mode = "slow"; const { id } = (await call("state", "/tasks", make())).j; for (let i = 0; i < 100 && !seen.length; i++) await sleep(5); assert.equal((await call("state", `/tasks/${id}/cancel`, {})).status, 200); mode = "ok"; await sleep(200); assert.equal((await call("state", `/tasks/${id}`)).j.state, "cancelled"); assert.equal(stored(id).length, 0); assert.equal((await call("state", `/tasks/${id}/cancel`, {})).status, 409); });
test("a file that is ready isn't made a second time, and one that is cancelled late never reaches the store", async () => {
  const d = await made("state"); assert.equal((await call("state", `/tasks/${d.id}/retry`, {})).status, 409); assert.equal(seen.length, 1);
  const { who, signIn } = await person("state"), puts = []; let go; const tasks = await alone({ store: { put: async (k) => puts.push(k), remove: async () => {}, link: async () => "" }, makers: { report: () => new Promise((r) => { go = () => r(Buffer.from("%PDF")); }) } }), t = tasks.add(who, make(), signIn);
  for (let i = 0; i < 200 && !go; i++) await sleep(5); tasks.cancel(who, t.id); go(); await sleep(30); assert.equal(t.state, "cancelled"); assert.deepEqual(puts, []);
});
test("a file maker that doesn't check who is asking never gets a person's sign-in", async () => { const { reportMaker } = await import(S.at("storage/lib/tasks.mjs")), at = `http://127.0.0.1:${maker.address().port}`, go = () => reportMaker({ renderer: at, bridge: at })({ task: { id: "x", format: "pdf", input: { spec } }, token: "t", signal: new AbortController().signal, step() {} }); mode = "unsafe"; await assert.rejects(go(), { code: "renderer_not_safe" }); assert.equal(seen.length, 0); mode = "ok"; await go(); assert.equal(seen.length, 1); });
test("what goes wrong is said in plain words, never with the machine's own", async () => {
  for (const [m, code, words] of [["broken", "failed", /Try again/], ["bad", "bad_report", /Section 1/], ["closed", "no_access", /Not for you/], ["page", "failed", /could not be made/]]) { mode = m; const { id } = (await call("state-2", "/tasks", make())).j, d = await until("state-2", id, "failed"); assert.equal(d.error.code, code, m); assert.match(d.error.message, words); assert.doesNotMatch(d.error.message, /stack/); assert.equal((await call("state-2", `/tasks/${id}/file`)).status, 409); assert.equal(stored(id).length, 0); }
  const { id } = (await call("state-2", "/tasks")).j.tasks[0]; mode = "ok"; assert.equal((await call("state-2", `/tasks/${id}/retry`, {})).status, 202); await until("state-2", id, "ready");
});
test("work that takes too long stops, and says so", async () => { const { reportMaker } = await import(S.at("storage/lib/tasks.mjs")), at = `http://127.0.0.1:${maker.address().port}`, steps = [], t0 = Date.now(); mode = "hang"; await assert.rejects(reportMaker({ renderer: at, bridge: at, seconds: 0.3, slowAfter: 0.1 })({ task: { id: "x", format: "pdf", input: { spec } }, token: "t", signal: new AbortController().signal, step: (s) => steps.push(s) }), { code: "too_slow" }); assert.ok(Date.now() - t0 < 5000, "at the limit it was given, 0.3 seconds here"); assert.match(steps.at(-1), /^Still working/); });
test("nobody's sign-in is used after it ran out or changed hands", async () => {
  const { who } = await person("state"), s = T.signedIn("state"), run = async (signIn) => { let used = 0; const tasks = await alone({ makers: { report: async () => { used++; return Buffer.from("%PDF"); } } }), t = tasks.add(who, make(), signIn); for (let i = 0; i < 100 && ["waiting", "working"].includes(t.state); i++) await sleep(5); return [t.state, t.error?.code ?? null, used]; };
  assert.deepEqual(await run(async () => s), ["ready", null, 1]); assert.deepEqual(await run(async () => null), ["failed", "sign_in_again", 0]); assert.deepEqual(await run(async () => T.signedIn("state-2")), ["failed", "sign_in_again", 0]);
  assert.deepEqual(await run(async () => ({ ...s, person: { ...s.person, expiresAt: Date.now() / 1000 + 2 } })), ["failed", "sign_in_again", 0]); assert.deepEqual(await run(async () => ({ ...s, person: { ...s.person, roles: [] } })), ["failed", "no_access", 0]);
});
test("nothing on disk holds a sign-in, and the files are for the service only", async () => { await made("state"); const dir = S.at("storage/state/tasks"), all = readdirSync(dir); assert.ok(all.length); for (const f of all) { assert.equal(statSync(join(dir, f)).mode & 0o077, 0, f); assert.doesNotMatch(readFileSync(join(dir, f), "utf8"), /Bearer|"token"/); assert.ok(!readFileSync(join(dir, f), "utf8").includes(T.signedIn("state").token)); } assert.equal(statSync(dir).mode & 0o077, 0); assert.doesNotMatch(readFileSync(S.at("storage/state/audit.jsonl"), "utf8"), /SECRET-WORDS/); });
test("after a restart open work says what to do, and never goes on by itself", async () => {
  const { who, signIn } = await person("state"), dir = mkdtempSync(join(S.dir, "tasks-")), a = await alone({ dir, atOnce: 1, makers: { report: () => new Promise(() => {}) } }); const one = a.add(who, make(), signIn), two = a.add(who, make(), signIn); for (let i = 0; i < 100 && one.state !== "working"; i++) await sleep(5); await sleep(20);
  let ran = 0; const b = await alone({ dir, makers: { report: async () => { ran++; } } }); assert.deepEqual([one, two].map((t) => { const x = b.mine(who, t.id); return [x.state, x.error.code]; }), [["failed", "interrupted"], ["failed", "sign_in_again"]]); await sleep(20); assert.equal(ran, 0);
});
test("a file goes after its days, can be made again, and its task goes later", async () => {
  const other = await made("analyst"), d = await made("analyst"), sweep = () => T.timers.find((t) => t.ms === 60_000).fn(), days = (Date.parse(d.expires) - Date.now()) / DAY; assert.ok(days > 6.9 && days <= 7, `${days}`);
  await later(6.9 * DAY, sweep); assert.equal(stored(d.id).length, 1); await later(7.1 * DAY, async () => { assert.equal((await call("analyst", `/tasks/${d.id}/file`)).status, 410, "even before the tidying"); }); assert.equal(stored(d.id).length, 0); assert.equal(stored(other.id).length, 1); await later(7.1 * DAY, sweep); assert.equal(stored(other.id).length, 0, "nobody has to ask for it");
  const e = (await call("analyst", `/tasks/${d.id}`)).j; assert.equal(e.state, "expired"); assert.equal(e.file, null); assert.equal(e.can.retry, true); await later(13.9 * DAY, sweep); assert.equal((await call("analyst", `/tasks/${d.id}`)).status, 200); await later(14.1 * DAY, sweep); assert.equal((await call("analyst", `/tasks/${d.id}`)).status, 404);
});
test("a deleted file is gone wholly, with everything the task said", async () => {
  const d = await made("state", { title: "Private-title" }); assert.equal((await call("state", `/tasks/${d.id}/delete`, {})).status, 200); assert.equal(stored(d.id).length, 0); assert.doesNotMatch(readFileSync(S.at(`storage/state/tasks/${d.id}.json`), "utf8"), /Private-title|SECRET-WORDS/); for (const [p, json] of [["", undefined], ["/file", undefined], ["/retry", {}]]) assert.equal((await call("state", `/tasks/${d.id}${p}`, json)).status, 404, p); assert.ok(!(await call("state", "/tasks")).j.tasks.some((t) => t.id === d.id));
  mode = "slow"; const { id } = (await call("state", "/tasks", make())).j; const no = await call("state", `/tasks/${id}/delete`, {}); assert.equal(no.status, 409); assert.match(no.j.error.message, /still being made/); mode = "ok"; await until("state", id, "ready");
});
test("news of a file reaches its owner only, and ends when they have signed out", async () => {
  const { taskRoutes } = await import(S.at("storage/lib/tasks.mjs")), tasks = await alone(), a = await person("state"), b = await person("analyst"), T0 = T.timers.length; let out = false, away = false;
  const every = globalThis.setInterval; globalThis.setInterval = (fn, ms) => { T.timers.push({ fn, ms }); return 0; };
  const listen = async (name) => { const got = { text: "", ended: false }, res = { writeHead() {}, write: (x) => { got.text += x; }, end: () => { got.ended = true; }, on() {} }; await taskRoutes({ tasks, login: "", pages: [], signIn: { current: async () => { if (away) throw Object.assign(new Error("away"), { status: 503 }); return out && name === "state" ? null : T.signedIn(name); } } })({ method: "GET", headers: {} }, res, new URL("http://x/tasks/events")); return got; };
  try { const [x, y] = [await listen("state"), await listen("analyst")], empty = y.text; const t = tasks.add(a.who, make(), a.signIn); for (let i = 0; i < 100 && t.state !== "ready"; i++) await sleep(5); assert.match(x.text, /"state":"ready"/); assert.equal(y.text, empty); assert.ok(b.who.owner !== a.who.owner);
    const beat = async () => { for (let i = 0; i < 3; i++) for (const h of T.timers.slice(T0)) await h.fn(); }; await beat(); assert.equal(x.ended, false); out = true; await beat(); assert.equal(x.ended, true); assert.match(x.text, /event: signed_out/); assert.equal(y.ended, false); assert.equal(tasks.watchers.size, 1);
    for (let i = 0; i < 5; i++) await listen("analyst"); await assert.rejects(listen("analyst"), { status: 429 });
    away = true; await beat(); assert.equal(y.ended, true); assert.doesNotMatch(y.text, /signed_out/); assert.equal(tasks.watchers.size, 0); // nobody is told they signed out only because it can't be checked
  } finally { globalThis.setInterval = every; }
});
