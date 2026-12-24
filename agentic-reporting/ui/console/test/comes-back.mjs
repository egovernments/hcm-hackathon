// A page whose first answers fail because a service is just starting: it says so in plain words and opens by itself. A real "no" is not asked again. It saves nothing.
//   IDENTITY=<platform/identity/identity> CORE=<folder of playwright-core> CHROME=<browser> node test/comes-back.mjs http://127.0.0.1:<port of a copy>
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
const { IDENTITY, CORE, CHROME } = process.env, AT = process.argv[2]; assert.ok(IDENTITY && CORE && CHROME && AT, "Give IDENTITY, CORE, CHROME and an address.");
const token = (who) => { try { return execFileSync(IDENTITY, ["token", "HCMDEMO", who], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { throw new Error(`no sign-in for ${who}`); } };
const { chromium } = createRequire(`${CORE}/`)("playwright-core"), b = await chromium.launch({ executablePath: CHROME }), t = token("state"), k = JSON.parse(Buffer.from(t.split(".")[1], "base64url"));
const no = (status, body) => (r) => r.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
const CASES = [["an empty 502", no(502, {}), true], ["a service that can't be reached", no(502, { error: { code: "SERVICE_DOWN", message: "The service that keeps reports and schedules can't be reached just now. Try again in a minute." } }), true], ["a dropped connection", (r) => r.abort(), true], ["not there", no(404, { error: { code: "NOT_FOUND", message: "There is no such report." } }), false]];
try {
  for (const [what, fail, comes] of CASES) {
    const c = await b.newContext({ viewport: { width: 390, height: 844 } }), p = await c.newPage(), errors = []; let asked = 0; p.setDefaultTimeout(40000); p.on("pageerror", (e) => errors.push(e.message.slice(0, 160)));
    await p.route("**/*", (r) => { const u = new URL(r.request().url()); if (u.pathname === "/auth/me") return r.fulfill({ json: { person: { tenant: "HCMDEMO", sub: k.sub, name: "state", username: "state", roles: ["state"], areas: k.areas ?? [] } } });
      if (u.pathname === "/api/setup" && (++asked <= 2 || !comes)) return fail(r); return r.continue({ headers: { ...r.request().headers(), authorization: `Bearer ${t}` } }); });
    await p.goto(`${AT}/#/reports/t_campaign-review`); const box = p.locator(".dg-alert[data-kind=error]"); await box.waitFor(); const says = await p.locator("main").innerText();
    assert.equal(says.includes("Not found"), !comes, `${what}: ${says}`); assert.equal(says.includes("This page asks again by itself."), comes, what); assert.ok(await box.getByRole("button", { name: "Try Again" }).count(), what);
    if (comes) { await p.locator(".dg-actionbar").waitFor(); assert.ok(asked >= 3 && asked <= 6, `${what}: asked ${asked} times`) /* two failures of ours; a copy under load may add one of its own */; } else { await p.waitForTimeout(7000); assert.equal(asked, 1, "a real no is not asked again"); }
    assert.deepEqual(errors, []); console.log("ok   ", what); await c.close();
  }
} finally { await b.close(); }
console.log("all passed");
