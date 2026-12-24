// Real sign-in through Keycloak in a browser, as each made-up person. A password goes from the identity tool straight into the form:
// never printed, stored or pictured. It changes nothing.   BASE=http://127.0.0.1:<port> node test/signin.mjs [--renew]   (--renew waits 11 minutes for a new token)
// Works in both sign-in modes.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
const { BASE: B, RULES } = process.env, ROOT = new URL("../../..", import.meta.url).pathname.replace(/\/$/, ""), require = createRequire(`${ROOT}/lenspack/node_modules/.pnpm/playwright-core@1.63.0/node_modules/playwright-core/`), { chromium } = require("playwright-core");
if (!B) { console.error("Nothing was started: name the Report setup to test in BASE, such as BASE=http://127.0.0.1:<port>"); process.exit(2); }
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: RULES ? [`--host-resolver-rules=${RULES}`] : [] });
const secret = (u) => execFileSync(process.env.IDENTITY ?? `${ROOT}/platform/identity/identity`, ["password", "HCMDEMO", u], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
async function signIn(user) {
  const c = await browser.newContext({ ignoreHTTPSErrors: !!RULES, viewport: { width: 1366, height: 768 } }), p = await c.newPage(); p.setDefaultTimeout(30000);
  await p.goto(`${B}/auth/login?tenant=HCMDEMO&next=${encodeURIComponent("/#/reports")}`); await p.fill("input[name=username]", user);
  try { await p.fill("input[name=password]", secret(user)); } catch { throw new Error(`could not fill the form for ${user}`); } // the tool's own error would show the value
  await p.press("input[name=password]", "Enter"); await p.waitForURL((u) => u.href.startsWith(B)); return { c, p };
}
async function fetchHere(path, headers) { const c = await browser.newContext({ ignoreHTTPSErrors: !!RULES }), p = await c.newPage(); try { await p.goto(`${B}/`); return await ask(p, path, headers); } finally { await c.close(); } }
const ask = (p, path, headers = {}) => p.evaluate(async ([path, headers]) => { const r = await fetch(path, { headers }); return { status: r.status, j: await r.json().catch(() => null) }; }, [path, headers]);
try {
  const plain = await fetchHere("/api/people"), only = !!plain.j.mustSignIn; // only Keycloak counts: a made-up role gets nothing, whatever the browser says
  if (only) { for (const x of ["/api/types", "/api/campaigns", "/chat/status"]) assert.equal((await fetchHere(x, { "x-demo-role": "national", "x-demo-person": "national" })).status, 401, x); console.log("a made-up role in a header: 401"); }
  for (const u of process.argv.find((x) => x.startsWith("--only="))?.slice(7).split(",") ?? ["national", "state", "district", "supervisor", "partner", "analyst"]) {
    const { c, p } = await signIn(u); await p.waitForSelector(".cards li"); if (process.env.SHOTS) for (const w of [360, 1366]) { await p.setViewportSize({ width: w, height: 768 }); await p.screenshot({ path: `${process.env.SHOTS}/signed-${u}-${w}.png` }); } assert.equal(await p.locator(".as select").count(), 0, "no menu of demo people");
    const t = await ask(p, "/api/types"); assert.equal(t.j.me.role, u); const n = (await p.locator(".cards li").count());
    const other = u === "national" ? "state" : "national"; // saying you are someone else, in the address or in a header
    await p.goto(`${B}/?as=${other}&role=${other}#/reports`); await p.waitForSelector(".cards li"); assert.equal((await ask(p, `/api/types?as=${other}&role=${other}`, { "x-demo-role": other, "x-demo-person": other })).j.me.role, u);
    const id = u === "partner" ? "t_partner-summary" : "t_daily-progress"; await p.goto(`${B}/#/reports/${id}`); await p.waitForSelector(".pages:not([data-busy]) .sheet img", { timeout: 60000 }).catch(async () => { throw new Error(`${u}: no preview. ${(await p.innerText("main")).slice(0, 900)}`); }); const pages = await p.innerText(".turn span");
    await p.goto(`${B}/#/reports`); await p.click("text=Sign Out"); await p.waitForURL((x) => x.href.startsWith(B)); await p.waitForSelector(only ? ".door a" : ".as select"); assert.equal((await ask(p, "/api/types")).status, 401); 
    await p.goto(`${B}/auth/login?tenant=HCMDEMO`); assert.ok(await p.locator("input[name=password]").count(), "Keycloak asks again after signing out");
    console.log(`${u}: signed in, ${n} cards, still ${u} when the address says ${other}, preview ${pages}, signed out`); await c.close();
  }
  for (const u of process.argv.some((x) => x.startsWith("--only=")) ? [] : ["no-area", "no-role"]) {
    const { c, p } = await signIn(u); await p.waitForTimeout(3000); const text = (await p.innerText("main").catch(() => p.innerText("body"))).replace(/\s+/g, " "), r = await ask(p, "/api/types");
    assert.ok(r.status >= 400, `${u} got ${r.status}`); assert.equal(await p.locator(".cards li").count(), 0); console.log(`${u}: ${r.status}, page says: ${text.slice(0, 260)}`); await c.close();
  }
  if (process.argv.includes("--renew")) {
    const { p } = await signIn("state"); await p.waitForSelector(".cards li"); for (let i = 0; i < 11; i++) await p.waitForTimeout(60_000);
    const r = await ask(p, "/api/types"); assert.equal(r.status, 200); assert.equal(r.j.me.role, "state"); await p.goto(`${B}/#/reports/t_daily-progress`); await p.waitForSelector(".parts"); console.log("still signed in and working after 11 minutes");
  }
  console.log("sign-in passed");
} catch (e) { console.log("FAILED", String(e.message).slice(0, 500)); process.exitCode = 1; } finally { await browser.close(); }
