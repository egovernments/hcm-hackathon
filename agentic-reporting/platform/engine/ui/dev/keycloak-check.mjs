// The pages on the real engine behind a made-up sign-in service with real tokens (the way of core/test/keycloak.test.mjs): PLAYWRIGHT=… CHROME=… [PICTURES=<folder>] node ui/dev/keycloak-check.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { start } from "../../core/engine.mjs";
import { pick } from "../../core/test/port.mjs";

const { SignJWT, exportJWK, generateKeyPair } = await import(createRequire(new URL("../../../identity/lib/node/index.mjs", import.meta.url)).resolve("jose")), { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? "playwright");
const PEOPLE = { district: ["district", "Zemebodor/Belepim"], state: ["state", "Zemebodor"], "supervisor-belozu": ["supervisor", "Zemebodor/Belepim/Belozu"], partner: ["partner", "Zemebodor"], nobody: [null, null] }, keys = await generateKeyPair("RS256"), codes = new Map(), state = mkdtempSync(join(tmpdir(), "engine-pages-"));
// The shared sign-in renews 30 s before the end, so a life of 42 s runs out after 12.
let next = "district", life = 300, refreshing = true, down = false, IDP;
const sign = (c) => { const now = Math.floor(Date.now() / 1000); return new SignJWT(c).setProtectedHeader({ alg: "RS256", kid: "one" }).setIssuer(`${IDP}/realms/HCMDEMO`).setAudience("engine").setIssuedAt(now).setExpirationTime(now + life).sign(keys.privateKey); };
const claims = (name) => ({ typ: "Bearer", tenant: "HCMDEMO", sub: `sub-${name}`, preferred_username: name, name: `${name} (demo)`, realm_access: { roles: [PEOPLE[name][0]].filter(Boolean) }, areas: [PEOPLE[name][1]].filter(Boolean), campaigns: ["*"] });
const idp = createServer(async (req, res) => {
  if (down) return res.destroy();
  const u = new URL(req.url, IDP), at = `${IDP}/realms/HCMDEMO`, json = (x, s = 200) => res.writeHead(s, { "content-type": "application/json" }).end(JSON.stringify(x)), go = (to) => res.writeHead(302, { location: to }).end();
  if (u.pathname.endsWith("/openid-configuration")) return json({ issuer: at, authorization_endpoint: `${at}/auth`, token_endpoint: `${at}/token`, jwks_uri: `${at}/certs`, end_session_endpoint: `${at}/logout`, response_types_supported: ["code"], subject_types_supported: ["public"], id_token_signing_alg_values_supported: ["RS256"], code_challenge_methods_supported: ["S256"] });
  if (u.pathname.endsWith("/certs")) return json({ keys: [{ ...await exportJWK(keys.publicKey), kid: "one", alg: "RS256", use: "sig" }] });
  if (u.pathname.endsWith("/auth")) { const code = `code-${Math.random()}`, to = new URL(u.searchParams.get("redirect_uri")); codes.set(code, { name: next, nonce: u.searchParams.get("nonce") }); to.searchParams.set("code", code); to.searchParams.set("state", u.searchParams.get("state")); to.searchParams.set("iss", at); return go(to.href); }
  if (u.pathname.endsWith("/logout")) return go(u.searchParams.get("post_logout_redirect_uri") ?? "/");
  if (u.pathname.endsWith("/token")) {
    let body = ""; for await (const b of req) body += b; const p = new URLSearchParams(body), again = p.get("grant_type") === "refresh_token", c = again ? { name: p.get("refresh_token") } : codes.get(p.get("code"));
    if (!c || (again && !refreshing)) return json({ error: "invalid_grant" }, 400);
    return json({ access_token: await sign(claims(c.name)), id_token: await sign({ sub: `sub-${c.name}`, nonce: c.nonce }), refresh_token: c.name, token_type: "Bearer", expires_in: life });
  }
  json({}, 404);
});
await new Promise((r) => idp.listen(0, "127.0.0.1", r)); IDP = `http://127.0.0.1:${idp.address().port}`;
process.env.ENGINE_THINK = "stand-in"; const port = await pick(), door = await pick(), DOOR = `http://127.0.0.1:${door}`;
const engine = await start({ port, state, say() {}, signInPort: door, signInUrl: DOOR, signInClient: { client: "engine", issuers: [{ tenant: "HCMDEMO", issuer: `${IDP}/realms/HCMDEMO`, dataTenant: "ng.state", label: "HCMDEMO", clientSecret: "made-up" }] } });
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ["--no-sandbox"] }), c = await browser.newContext({ viewport: { width: 1366, height: 844 } }), p = await c.newPage(), errors = [];
p.on("pageerror", (e) => errors.push(e.message)); p.on("console", (m) => { if (/Content Security|Refused/.test(m.text())) errors.push(m.text()); });
const link = (name) => p.getByRole("link", { name, exact: true }), title = (t) => p.locator("h1", { hasText: t }).waitFor(), ok = (what) => console.log("ok   ", what), me = async () => (await c.request.get(DOOR + "/api/me")).status();
const out = async () => { await p.locator(".who").click(); await link("Sign out").click(); await title("Sign in"); };
let failed = 1;
try {
  await p.goto(DOOR + "/#/send"); await title("Sign in"); await link("Sign in").click(); await p.locator("#text").waitFor(); assert.match(await p.locator(".who").innerText(), /district \(demo\)\s+District/); assert.equal(await p.evaluate(() => location.hash), "#/send"); ok("signed in, and back on the wanted page");
  await p.locator("input[name=type][value='report.received']").check(); await p.locator("#text").fill("The boxes are empty here since the morning."); await p.locator("form button[type=submit]").click(); await p.getByText("The engine received it").or(p.getByText("nobody acts on it")).waitFor(); ok("a message sent from the pages is taken");
  if (process.env.PICTURES) await p.screenshot({ path: `${process.env.PICTURES}/keycloak-send.png` });
  await p.waitForTimeout(3000); const door = (hash) => p.goto(`${DOOR}/auth/login?tenant=HCMDEMO&next=${encodeURIComponent("/" + hash)}`), sent = p.getByText("The boxes are empty here since the morning."), town = (await p.locator("select[name=place] option:checked").innerText()).split(",")[0];
  await door(`#/story/latest?place=${town}`); await sent.first().waitFor(); assert.match(await p.evaluate(() => location.hash), /^#\/story\/ev_/); ok("the link to the newest shortage survives the sign-in");
  await door(`#/story/latest?place=${town}&answered=1`); await title("Nobody has answered a request"); ok("and the one for an answered request, with nothing there yet"); await p.goto(DOOR + "/#/send"); await p.locator("#text").waitFor();
  await out(); assert.equal(await me(), 401); ok("signed out");
  // Signed out in another tab, then somebody else signs in there: the old tab shows nothing of the person before.
  next = "state"; await link("Sign in").click(); await p.locator(".who", { hasText: "state (demo)" }).waitFor(); await p.goto(DOOR + "/#/live"); await p.locator(".fig").first().waitFor();
  const other = await c.newPage(); next = "supervisor-belozu"; await other.goto(DOOR + "/auth/logout"); const from = Date.now(); await p.waitForFunction(() => !document.documentElement.outerHTML.includes("state (demo)"), null, { timeout: 20000 }); console.log("       the old tab was cleared after", Date.now() - from, "ms");
  await p.locator(".who, .alone").first().waitFor(); // here both tabs count as visible, so the old one goes to sign in by itself; two sign-ins at the same moment would share one cookie
  await other.goto(DOOR + "/auth/login?tenant=HCMDEMO&next=/"); await other.locator(".who", { hasText: "supervisor-belozu (demo)" }).waitFor(); await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))); await p.locator(".who", { hasText: "supervisor-belozu (demo)" }).waitFor(); assert.equal(await p.getByText("state (demo)").count(), 0); await other.close(); ok("signed out in another tab, somebody else signs in: nothing of the person before stays"); await out();
  next = "partner"; await link("Sign in").click(); await title("isn't for your role"); await link("Sign out").click(); await title("Sign in"); ok("partner");
  next = "nobody"; await link("Sign in").click(); await title("Your account can't open this page"); await link("Sign out").click(); await title("Sign in"); ok("an account without a role");
  next = "district"; life = 42; refreshing = false; await link("Sign in").click(); await p.locator(".who").waitFor(); await p.goto(DOOR + "/#/send"); await p.locator("#text").fill("Half a sentence");
  await p.locator("h1", { hasText: "Your sign-in has ended" }).waitFor({ timeout: 60000 }); assert.doesNotMatch(await p.evaluate(() => document.documentElement.outerHTML), /Half a sentence|\(demo\)/); life = 300; refreshing = true; await link("Sign in").click(); await p.locator(".who").waitFor(); assert.equal(await p.locator("#text").inputValue(), "Half a sentence"); ok("run out while typing: said, and the text is back after signing in");
  await out(); life = 42; await link("Sign in").click(); await p.locator(".who").waitFor(); down = true; await p.waitForTimeout(15000); console.log("       /api/me while the sign-in service is away:", await me());
  await p.reload(); await p.locator("h1").waitFor(); await p.waitForTimeout(500); console.log("       the page then says:", (await p.locator("h1").innerText())); await c.clearCookies(); await p.goto(DOOR + "/"); await p.reload(); await title("Sign in"); await link("Sign in").click(); await p.waitForTimeout(3000); console.log("       pressing Sign in then leads to:", new URL(p.url()).pathname, (await p.locator("body").innerText()).slice(0, 200));
  assert.deepEqual(errors, []); failed = 0; console.log("all well");
} catch (e) { console.log("FAIL", e.message.split("\n").slice(0, 8).join("\n     "), "\n", p.url(), (await p.locator("body").innerText().catch(() => "")).slice(0, 300), "\n", (await Promise.all(c.pages().slice(1).map((x) => x.locator("body").innerText()))).join().slice(0, 300)); } finally { await browser.close(); await engine.stop(); idp.close(); idp.closeAllConnections(); rmSync(state, { recursive: true, force: true }); }
process.exit(failed);
