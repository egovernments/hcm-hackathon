import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { serve } from "../dev/mock.mjs";

async function open(scene = "day", person = "p_district") {
  const s = await serve({ scene, port: 0, pace: 0 }), base = `http://127.0.0.1:${s.port}`; let cookie = "";
  const call = async (path, body) => { const r = await fetch(base + path, { method: body ? "POST" : "GET", headers: { cookie, "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); if (r.headers.get("set-cookie")) cookie = r.headers.get("set-cookie").split(";")[0]; return { status: r.status, headers: r.headers, body: await r.json().catch(() => null) }; };
  if (person) await call("/api/sign-in", { person });
  return { ...s, base, call };
}
test("pages are served with the strict policy, and nothing outside the two folders", async () => {
  const s = await open(); try {
    const r = await fetch(s.base + "/"); assert.equal(r.status, 200); assert.match(r.headers.get("content-security-policy"), /script-src 'self';/); assert.doesNotMatch(r.headers.get("content-security-policy"), /unsafe/);
    for (const p of ["/js/main.js", "/js/percent.js", "/app.css", "/shared/tokens.css", "/shared/fonts/roboto-latin-400-normal.woff2"]) assert.equal((await fetch(s.base + p)).status, 200, p);
    for (const p of ["/..%2fdev%2fmock.mjs", "/shared/..%2f..%2fpackage.json", "/nothing"]) assert.equal((await fetch(s.base + p)).status, 404, p);
  } finally { await s.close(); }
});
test("a yes counts once; a different answer and a wrong hash are refused with the state now", async () => {
  const s = await open(); try {
    const { items } = (await s.call("/api/approvals")).body, r = items.find((x) => x.kind === "ask" && x.can_answer), path = `/api/approvals/${r.id}`;
    assert.equal((await s.call(path, { yes: true, contents_hash: "wrong" })).status, 409);
    const both = await Promise.all([s.call(path, { yes: true, contents_hash: r.contents_hash }), s.call(path, { yes: true, contents_hash: r.contents_hash })]);
    assert.deepEqual(both.map((x) => x.status), [200, 200]);
    const no = await s.call(path, { yes: false, contents_hash: r.contents_hash }); assert.equal(no.status, 409); assert.equal(no.body.request.state, "approved");
    const { events } = (await s.call(`/api/chain/${r.chain}`)).body; assert.equal(events.filter((e) => e.type === "action.done" && e.data.action === "stock.request").length, 1);
  } finally { await s.close(); }
});
test("signed out, partner, state only, not known", async () => {
  const s = await open("unknown", null); try {
    assert.equal((await s.call("/api/status")).status, 401);
    await s.call("/api/sign-in", { person: "p_partner" }); assert.equal((await s.call("/api/me")).body.may.see, false); assert.equal((await s.call("/api/status")).status, 403);
    await s.call("/api/sign-in", { person: "p_district" }); assert.equal((await s.call("/api/mode", { mode: "normal" })).status, 403);
    const { today, waiting_for_me } = (await s.call("/api/status")).body; assert.equal(today.records.value, null); assert.ok(today.records.reason); assert.equal(waiting_for_me, null);
  } finally { await s.close(); }
});
test("a report read as solved goes only to the person told, and is seen once", async () => {
  const s = await open(); try {
    const { items } = (await s.call("/api/unseen")).body; assert.deepEqual(items.map((x) => x.why), ["told", "nobody", "nobody"]); assert.ok(items[0].text);
    for (const x of items) { assert.equal(x.responsible.role, "district"); for (const k of ["id", "type", "place", "at"]) assert.ok(x.event[k], k); }
    for (let i = 0; i < 2; i++) assert.equal((await s.call(`/api/unseen/${items[0].event.id}`, { seen: true })).status, 200);
    const { events } = (await s.call(`/api/chain/${items[0].event.chain}`)).body; assert.equal(events.filter((e) => e.type === "report.seen").length, 1);
    assert.equal((await s.call("/api/status")).body.unseen_reports, 2);
  } finally { await s.close(); }
  const t = await open(); try {
    const { id } = (await t.call("/api/unseen")).body.items[0].event; await t.call("/api/sign-in", { person: "p_state" });
    assert.equal((await t.call("/api/unseen")).body.items.length, 0); assert.equal((await t.call(`/api/unseen/${id}`, { seen: true })).status, 404);
  } finally { await t.close(); }
});
test("no page code builds HTML from text or uses inline code", async () => {
  const dir = new URL("../public/", import.meta.url);
  for (const f of await readdir(new URL("js/", dir))) assert.doesNotMatch(await readFile(new URL("js/" + f, dir), "utf8"), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function|\.style\b/, f);
  const html = await readFile(new URL("index.html", dir), "utf8"); assert.doesNotMatch(html, /\son\w+=|style=|<style|<script(?![^>]*src=)/);
});
