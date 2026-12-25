// The live service on 8542: the browser's sign-in cookie, calls from other pages, and rights that shrink after a file was made.
import { test } from "node:test"; import assert from "node:assert/strict"; import { mkdtempSync, rmSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
import { login, token } from "./login.mjs"; import { ownerOf, Tasks } from "../lib/tasks.mjs"; import { person, verifier } from "../lib/signin.mjs";
const LIVE = process.env.TASKS_URL ?? "http://127.0.0.1:8542", PAGE = process.env.SUPERSET_URL ?? "http://127.0.0.1:8517", spec = { id: "t", title: "T", campaign: "SMC 2026", audience: "internal", filters: [], sections: [{ id: "a", title: "T", show: "text", text: "x" }] };
test("with the cookie: list, open and cancel from our pages only, never make", async () => {
  const me = await login(process.env.FILES_URL ?? "http://127.0.0.1:8528", "supervisor"), at = "/tasks"; // the cookie is set by 8528; the same calls are served there
  const post = (path, headers) => me(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ kind: "report", format: "pdf", title: "x", spec }) });
  assert.equal((await me(at)).status, 200);
  const code = async (r) => [r.status, (await r.json()).error.code], id = "/tasks/00000000-0000-0000-0000-000000000000";
  assert.deepEqual(await code(await post("/tasks", { origin: PAGE })), [403, undefined]); // 8528 itself takes no calls from other pages
  assert.deepEqual(await code(await post(`${id}/cancel`, {})), [403, "other_page"]); assert.deepEqual(await code(await post(`${id}/retry`, {})), [403, "other_page"]);
});
test("8542 with that cookie", async () => {
  let cookie; const real = globalThis.fetch; globalThis.fetch = (u, o) => { const c = o?.headers?.cookie; if (/hcm_storage_8528=/.test(c ?? "")) cookie = c; return real(u, o); };
  const me = await login(process.env.FILES_URL ?? "http://127.0.0.1:8528", "supervisor"); await me("/tasks"); globalThis.fetch = real; assert.ok(cookie);
  const go = async (path, method, origin) => { const r = await fetch(LIVE + path, { method, headers: { cookie, ...(origin ? { origin } : {}), ...(method === "POST" ? { "content-type": "application/json" } : {}) }, body: method === "POST" ? JSON.stringify({ kind: "report", format: "pdf", title: "x", spec }) : undefined }); return [r.status, (await r.json()).error?.code, r.headers.get("access-control-allow-origin")]; }, id = "/tasks/00000000-0000-0000-0000-000000000000";
  assert.deepEqual(await go("/tasks", "GET", PAGE), [200, undefined, PAGE]); assert.equal((await go("/tasks", "GET", process.env.OPEN_DATA_URL ?? "http://127.0.0.1:8510"))[2], null, "another page can't read the answer");
  assert.deepEqual((await go("/tasks", "POST", PAGE)).slice(0, 2), [403, "server_only"]); assert.deepEqual((await go(`${id}/cancel`, "POST", PAGE)).slice(0, 2), [404, "no_task"]);
  for (const what of ["", `${id.slice(6)}/cancel`, `${id.slice(6)}/retry`]) { assert.equal((await go(`/tasks${what}`, "POST"))[1], "other_page"); assert.equal((await go(`/tasks${what}`, "POST", process.env.OPEN_DATA_URL ?? "http://127.0.0.1:8510"))[0], 403); }
});
test("a file isn't opened once its owner may see less than when it was made", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hack-tasks-")), t = token("state"), p = await verifier("tests")(t), who = { ...person(p), owner: ownerOf(p) };
  const tasks = new Tasks({ dir, address: LIVE, log() {}, makers: { report: async () => Buffer.from("%PDF") }, store: { put: async () => {}, remove: async () => {}, link: async () => "link" } });
  try {
    const task = tasks.add(who, { kind: "report", format: "pdf", title: "x", spec }, async () => ({ person: p, token: t })); for (let i = 0; i < 50 && task.state !== "ready"; i++) await new Promise((r) => setTimeout(r, 20)); assert.equal(task.state, "ready");
    assert.equal(await tasks.open(who, task.id), "link"); const less = async (x) => assert.rejects(tasks.open({ ...who, ...x }, task.id), (e) => e.status === 403, JSON.stringify(x).slice(0, 80));
    await less({ places: [{ state: "Kelerizu" }] }); await less({ places: [{ state: "Zemebodor", lga: "Belepim" }] }); await less({ campaigns: [] }); await less({ version: "partner" });
    const k = Object.keys(who.measures).find((k) => who.measures[k].how === "shown"); await less({ measures: { ...who.measures, [k]: { how: "never" } } }); assert.equal(await tasks.open({ ...who, places: "all" }, task.id), "link", "more is fine");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test("a sign-in that has run out before the work starts makes nothing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hack-tasks-")), p = await verifier("tests")(token("state")), who = { ...person(p), owner: ownerOf(p) }; let ran = 0;
  const tasks = new Tasks({ dir, address: LIVE, log() {}, makers: { report: async () => { ran++; } }, store: {} });
  try { const task = tasks.add(who, { kind: "report", format: "pdf", title: "x", spec }, async () => ({ person: { ...p, expiresAt: Date.now() / 1000 }, token: "x" })); await new Promise((r) => setTimeout(r, 50)); assert.equal(task.state, "failed"); assert.equal(task.error.code, "sign_in_again"); assert.equal(ran, 0); }
  finally { rmSync(dir, { recursive: true, force: true }); }
});
