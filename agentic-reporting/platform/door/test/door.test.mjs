// Against the running door, proxy and Keycloak. Expected lists are written out by hand here on purpose: they are what was agreed, not what the code says.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Browser } from "./browser.mjs";
const AT = "http://127.0.0.1", HOME = `${process.env.HOME_URL ?? "http://127.0.0.1:8500"}${process.env.HOME_PATH ?? "/agentic-reporting/home"}`;
const REPORTS = ["Finished campaign reports", "Campaign reports, version 1", "Report setup"], OLD = ["Report writer"];
const SEES = {
  national: [...REPORTS, ...OLD, "Test inbox", "Access console"], state: [...REPORTS, "Big files"], district: REPORTS, supervisor: REPORTS, partner: REPORTS,
  analyst: [...REPORTS, "Big files", "SQL for analysts"], admin: ["Access console"],
};
const GATES = { 8516: "Test inbox", 8527: "Report writer" };
const cards = (body) => [...body.matchAll(/<section class="dg-card[^>]*>.*?<h[23] class="dg-h[23]">([^<]+)</g)].map((m) => m[1]);
const links = (body) => [...body.matchAll(/class="dg-btn [^"]*" href="([^"]+)">Open/g)].map((m) => m[1].replaceAll("&#38;", "&"));

for (const [user, want] of Object.entries(SEES)) test(`${user}: the right tools, one password, and nothing else opens`, { timeout: 60_000 }, async () => {
  const b = new Browser(), r = await b.open(HOME, user);
  assert.equal(r.status, 200); assert.equal(r.at, HOME);
  assert.deepEqual(cards(r.body).sort(), [...want].sort());
  assert.match(r.body, /Sign out/); if (user === "district") assert.match(r.body, /Belepim, Zemebodor/);
  for (const l of links(r.body)) { // every tool on the page opens, without the password form
    const t = await b.go(l);
    assert.equal(t.status, 200, l); assert.equal(new URL(t.at).port, new URL(l).port, "ended at " + t.at); assert.doesNotMatch(t.body, /login-actions/, l);
  }
  assert.equal(b.forms, 1);
  for (const [port, name] of Object.entries(GATES)) {
    const t = await b.go(`${AT}:${port}/`), api = await b.go(`${AT}:${port}/api/v1/messages`, { headers: { accept: "application/json" }, stay: true });
    if (want.includes(name)) { assert.equal(t.status, 200, name); continue; }
    assert.equal(t.status, 403, name); assert.match(t.body, /is not open to you/); assert.equal(api.status, 403);
  }
});
test("accounts that must get nothing, and the second tenant", { timeout: 60_000 }, async () => {
  for (const user of ["no-role", "no-area", "unknown-role", "two-roles", "no-campaign"]) {
    const b = new Browser(), r = await b.open(HOME, user);
    assert.equal(r.status, 403, user); assert.deepEqual(links(r.body), []); assert.match(r.body, /Sign out/);
    assert.equal((await b.go(`${process.env.INBOX_URL ?? "http://127.0.0.1:8516"}/`)).status, 403, user);
  }
  for (const [user, want] of [["district", REPORTS], ["other-national", [...REPORTS, "Access console"]]]) { // the demos hold HCMDEMO's data only
    const b = new Browser(), r = await b.open(HOME, user, "HCMOTHER");
    assert.equal(r.status, 200); assert.deepEqual(cards(r.body).sort(), [...want].sort());
    for (const port of Object.keys(GATES)) assert.equal((await b.go(`${AT}:${port}/`)).status, 403, `${user} ${port}`);
  }
});
test("without a sign-in, or with a made-up one, no gate opens", async () => {
  for (const port of Object.keys(GATES)) for (const headers of [{}, { cookie: "hcm_home_8500=x" }, { authorization: "Bearer x.y.z" }, { "x-door-tool": "none", "x-door-method": "GET" }]) {
    const r = await fetch(`${AT}:${port}/`, { headers, redirect: "manual" });
    assert.equal(r.status, 401, `${port} ${JSON.stringify(headers)}`);
  }
  for (const port of Object.keys(GATES)) assert.equal((await fetch(`${AT}:${port}//`, { redirect: "manual" })).status, 400);
  for (const p of ["/_door/check", "/refused"]) assert.notEqual((await fetch(`${process.env.INBOX_URL ?? "http://127.0.0.1:8516"}${p}`, { redirect: "manual" })).status, 204);
  for (const to of ["https://example.org/x", "//example.org", "javascript:alert(1)", "/\\example.org"]) {
    const r = await fetch(`${process.env.HOME_URL ?? "http://127.0.0.1:8500"}/auth/go?tool=hack-inbox&to=${encodeURIComponent(to)}`, { redirect: "manual", headers: { accept: "text/html" } });
    assert.equal(r.status, 302); assert.ok(r.headers.get("location").startsWith("/auth/login?"));
  }
});
test("back to where you were going, never to another site; changes only from the tool's own page", async () => {
  const b = new Browser(), r = await b.open(`${process.env.INBOX_URL ?? "http://127.0.0.1:8516"}/search?q=a+b`, "national");
  assert.equal(new URL(r.at).port, "8516"); assert.match(r.at, /\/search\?q=a\+b$/);
  for (const to of ["https://example.org/x", "//example.org", "/\\example.org"]) { const x = await b.go(`${process.env.HOME_URL ?? "http://127.0.0.1:8500"}/auth/go?tool=hack-inbox&to=${encodeURIComponent(to)}`, { stay: true }); assert.equal(new URL(x.headers.get("location")).host, new URL(process.env.INBOX_URL ?? "http://127.0.0.1:8516").host, to); }
  const other = await b.go(`${process.env.INBOX_URL ?? "http://127.0.0.1:8516"}/api/v1/nothing`, { method: "POST", headers: { origin: "http://127.0.0.1:8512", accept: "application/json" }, stay: true });
  assert.equal(other.status, 403);
  const own = await b.go(`${process.env.INBOX_URL ?? "http://127.0.0.1:8516"}/api/v1/nothing`, { method: "POST", headers: { origin: `${process.env.INBOX_URL ?? "http://127.0.0.1:8516"}`, accept: "application/json" }, stay: true });
  assert.notEqual(own.status, 403); assert.notEqual(own.status, 401);
});
test("sign out: the door refuses at once, and Keycloak asks for the password again", async () => {
  const b = new Browser(); await b.open(HOME, "national");
  assert.equal((await b.go(`${process.env.INBOX_URL ?? "http://127.0.0.1:8516"}/`)).status, 200);
  const old = new Map(b.jar), out = await b.go(`${process.env.HOME_URL ?? "http://127.0.0.1:8500"}/auth/logout`);
  assert.equal(out.at, `${process.env.HOME_URL ?? "http://127.0.0.1:8500"}/`); assert.match(out.body, /You are not signed in/);
  b.jar = new Map([...old].filter(([k]) => k.includes("hcm_home"))); // a copied cookie is worth nothing after signing out
  for (const u of [HOME, `${process.env.INBOX_URL ?? "http://127.0.0.1:8516"}/`]) assert.match((await b.go(u)).at, /:8500\/auth\/login|:8520\//);
  const typed = b.forms; assert.equal((await b.open(HOME, "national")).at, HOME); assert.equal(b.forms, typed + 1);
});
