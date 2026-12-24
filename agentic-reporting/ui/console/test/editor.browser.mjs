// From a report to the reports app's editor and back by its number, in a browser. It makes one draft and removes it.
//   IDENTITY=... CORE=<folder of playwright-core> CHROME=<browser> node test/editor.browser.mjs http://127.0.0.1:<port of a copy started with EDITOR_LINK=1>
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
const { IDENTITY, CORE, CHROME } = process.env, AT = process.argv[2], TYPE = "t_stock-ledger"; assert.ok(IDENTITY && CORE && CHROME && AT); assert.ok(!/:8540\b/.test(AT), "Only on a copy.");
const t = (() => { try { return execFileSync(IDENTITY, ["token", "HCMDEMO", "state"], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { throw new Error("no sign-in"); } })();
const { chromium } = createRequire(`${CORE}/`)("playwright-core"), b = await chromium.launch({ executablePath: CHROME }), k = JSON.parse(Buffer.from(t.split(".")[1], "base64url")), H = { authorization: `Bearer ${t}`, "content-type": "application/json" };
const setup = async (q) => (await fetch(`${AT}/api/setup?${q}`, { headers: H })).json(); assert.equal((await setup(`type=${TYPE}`)).saved, null, "this person already has a report of this type"); let id = null;
try {
  const c = await b.newContext({ viewport: { width: 1366, height: 844 } }), p = await c.newPage(), errors = []; p.setDefaultTimeout(60000); p.on("pageerror", (e) => errors.push(e.message.slice(0, 160)));
  await p.route("**/*", (r) => (new URL(r.request().url()).pathname === "/auth/me" ? r.fulfill({ json: { person: { tenant: "HCMDEMO", sub: k.sub, name: "state", username: "state", roles: ["state"], areas: k.areas ?? [] } } }) : r.continue({ headers: { ...r.request().headers(), authorization: `Bearer ${t}` } })));
  await p.goto(`${AT}/#/reports/${TYPE}`); await p.locator(".dg-actionbar").waitFor(); const link = p.getByRole("link", { name: "Open in the Editor" }); assert.equal(await link.count(), 0, "nothing saved, nothing to open");
  await p.getByRole("button", { name: "Save as Draft" }).click(); await link.waitFor(); id = (await setup(`type=${TYPE}`)).saved.id; assert.ok((await link.getAttribute("href")).endsWith(`/#/report/${id}`) || decodeURIComponent(await link.getAttribute("href")).endsWith(`/#/report/${id}`));
  await p.goto(`${AT}/#/reports/${id}`); await p.reload(); await p.locator(".dg-actionbar").waitFor(); assert.ok((await p.locator("main").innerText()).includes("Stock ledger")); await link.waitFor(); console.log("ok    opened by its number");
  await p.locator(".sheet, .prev").first().waitFor(); const parts = p.locator("ol.parts > li"), n = await parts.count(); await p.locator("button.name").first().click(); await p.locator("ol.parts .do").getByRole("button", { name: /^Remove / }).click() /* not the AI example "Remove …" above it */; await parts.nth(n - 1).waitFor({ state: "detached" }); await link.click(); await p.getByText("Save your changes first. Then you can open the report in the editor.").waitFor(); assert.ok(p.url().includes(id)); console.log("ok    changes are saved first");
  await p.getByRole("button", { name: "Save as Draft" }).click(); await p.getByText("Saved as a draft").waitFor(); p.once("dialog", (d) => d.accept()); await p.getByRole("button", { name: "Delete Draft" }).click(); await p.waitForURL((u) => u.hash.startsWith(`#/reports/${TYPE}`)); await p.getByText("Not saved yet.").waitFor(); assert.equal((await setup(`type=${TYPE}`)).saved, null); id = null; assert.deepEqual(errors, []); console.log("ok    deleting it leads back to its type");
} finally { await b.close(); if (id) await fetch(`${AT}/api/draft/remove`, { method: "POST", headers: H, body: JSON.stringify({ id }) }); }
console.log("all passed");
