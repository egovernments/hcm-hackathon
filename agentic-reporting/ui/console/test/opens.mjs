// Does a report's page open in a real browser, for every kind of reader, and does Validate? Any error on the page counts. It saves nothing.
//   IDENTITY=.../platform/identity.work/identity CORE=<folder of playwright-core> CHROME=<browser> node test/opens.mjs http://127.0.0.1:<port of a copy>
// The access administrator is here because their answer comes from another file (quiet.mjs) and once lacked fields the page needs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
const { IDENTITY, CORE, CHROME } = process.env, AT = process.argv[2]; assert.ok(IDENTITY && CORE && CHROME && AT, "Give IDENTITY, CORE, CHROME and an address.");
const token = (who) => { try { return execFileSync(IDENTITY, ["token", "HCMDEMO", who], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { throw new Error(`no sign-in for ${who}`); } };
const { chromium } = createRequire(`${CORE}/`)("playwright-core"), b = await chromium.launch({ executablePath: CHROME }), bad = [];
try {
  for (const who of ["admin", "national", "district", "partner"]) {
    const t = token(who), k = JSON.parse(Buffer.from(t.split(".")[1], "base64url")), c = await b.newContext({ viewport: { width: 1366, height: 768 } }), p = await c.newPage(), errors = []; p.setDefaultTimeout(20000); p.on("pageerror", (e) => errors.push(e.message.slice(0, 160)));
    await p.route("**/*", (r) => (new URL(r.request().url()).pathname === "/auth/me" ? r.fulfill({ json: { person: { tenant: "HCMDEMO", sub: k.sub, name: who, username: who, roles: [who], areas: k.areas ?? [] } } }) : r.continue({ headers: { ...r.request().headers(), authorization: `Bearer ${t}` } })));
    await p.goto(`${AT}/#/reports/${who === "partner" ? "t_partner-summary" : "t_campaign-review"}`); await p.locator(".dg-actionbar").waitFor().catch(() => errors.push("the report doesn't open"));
    if (!errors.length) { await p.getByRole("tab", { name: /Validate/ }).click(); await p.waitForTimeout(1500); if (!(await p.locator(".dg-actionbar").count())) errors.push("Validate doesn't open"); }
    console.log(errors.length ? "WRONG" : "ok   ", who, errors.join("; ")); if (errors.length) bad.push(who); await c.close();
  }
} finally { await b.close(); }
process.exitCode = bad.length ? 1 : 0;
