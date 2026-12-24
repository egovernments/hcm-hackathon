// The way to live's sign-in page through the test door: only for that page, and only on this machine. Everything here is made up; no real door is asked.
import assert from "node:assert/strict"; import { execFileSync } from "node:child_process"; import { mkdtempSync, readFileSync } from "node:fs"; import https from "node:https"; import { tmpdir } from "node:os"; import { join } from "node:path"; import test from "node:test";
import { ask } from "../matrix/door.mjs"; import { inTurn } from "../matrix/superset.mjs";
const PAGE = "https://signin.example.org/realms/HCMDEMO/x?a=1";
test("the sign-in page goes through the door with its own name, cookies and form; nothing else does", async () => {
  const dir = mkdtempSync(join(tmpdir(), "door-test-")); execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "1", "-subj", "/CN=door", "-keyout", join(dir, "k"), "-out", join(dir, "c")], { stdio: "ignore" });
  const seen = [], door = https.createServer({ key: readFileSync(join(dir, "k")), cert: readFileSync(join(dir, "c")) }, (q, r) => { let b = ""; q.on("data", (x) => (b += x)).on("end", () => { seen.push([q.method, q.headers.host, q.url, q.headers.cookie, b]); r.writeHead(302, { location: "http://127.0.0.1/back", "set-cookie": ["a=1", "b=2"] }).end("ok"); }); });
  await new Promise((ok) => door.listen(0, "127.0.0.1", ok)); const real = globalThis.fetch, direct = []; globalThis.fetch = async (u) => (direct.push(String(u)), new Response("direct"));
  try {
    process.env.HCM_LIVE_DOOR = `127.0.0.1:${door.address().port}`; const r = await ask(PAGE, { method: "POST", headers: { cookie: "c=3" }, body: new URLSearchParams({ username: "x" }) });
    assert.deepEqual(seen, [["POST", "signin.example.org", "/realms/HCMDEMO/x?a=1", "c=3", "username=x"]]); assert.equal(r.status, 302); assert.equal(r.headers.get("location"), "http://127.0.0.1/back"); assert.deepEqual(r.headers.getSetCookie(), ["a=1", "b=2"]);
    await ask("https://reports.example.org/superset/login/HCMDEMO"); assert.deepEqual(seen.splice(1).map((x) => x.slice(0, 3)), [["GET", "reports.example.org", "/superset/login/HCMDEMO"]], "Superset by its public name: people are sent back only there");
    for (const u of ["https://reports.example.org/", "https://reports.example.org/r/x", "https://reports.example.org/supersetx", "https://setup.example.org/superset/", "https://signin.example.org.example.test/", "http://other.example.org:8517/superset/"]) await ask(u); assert.equal(seen.length, 1); assert.equal(direct.length, 6, "everything else goes the usual way");
    for (const bad of ["door.example.org:18444", "127.0.0.1.example.test:1"]) { process.env.HCM_LIVE_DOOR = bad; await assert.rejects(ask(PAGE), /on this machine/); }
    delete process.env.HCM_LIVE_DOOR; await ask(PAGE); assert.equal(direct.length, 7, "without the setting nothing goes through a door");
  } finally { globalThis.fetch = real; delete process.env.HCM_LIVE_DOOR; door.close(); }
});
test("on live a failed sign-in or one wrong answer ends the run before the next person signs in", async () => {
  const walk = async (answers, strict) => { const signed = []; let stopped = false; await inTurn(Object.keys(answers), async (p) => { signed.push(p); if (answers[p] === "no sign-in") throw new Error("400"); return answers[p]; }, strict).catch(() => (stopped = true)); return [signed.join(""), stopped]; };
  assert.deepEqual(await walk({ a: 0, b: 0 }, true), ["ab", false]); assert.deepEqual(await walk({ a: 1, b: 0 }, true), ["a", true]); assert.deepEqual(await walk({ a: "no sign-in", b: 0 }, true), ["a", true]);
  assert.deepEqual(await walk({ a: 1, b: 0 }, false), ["ab", false], "on a copy the rest is still asked");
});
