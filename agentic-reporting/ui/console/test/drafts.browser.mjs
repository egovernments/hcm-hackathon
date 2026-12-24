// In a browser: save a draft, delete it with the question before it; one filled button while texts are edited; a campaign that is over can only be sent once.
//   IDENTITY=... CORE=<folder of playwright-core> CHROME=<browser> OUT=<folder for pictures> node test/drafts.browser.mjs http://127.0.0.1:<port of a copy>
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
const { IDENTITY, CORE, CHROME, OUT } = process.env, AT = process.argv[2], TYPE = "t_stock-ledger"; assert.ok(IDENTITY && CORE && CHROME && OUT && AT, "Give IDENTITY, CORE, CHROME, OUT and an address."); assert.ok(!/:8540\b/.test(AT), "Only on a copy.");
const token = (who) => { try { return execFileSync(IDENTITY, ["token", "HCMDEMO", who], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { throw new Error(`no sign-in for ${who}`); } };
const { chromium } = createRequire(`${CORE}/`)("playwright-core"), b = await chromium.launch({ executablePath: CHROME }), t = token("state"), k = JSON.parse(Buffer.from(t.split(".")[1], "base64url")), H = { authorization: `Bearer ${t}`, "content-type": "application/json" };
const setup = async () => (await fetch(`${AT}/api/setup?type=${TYPE}`, { headers: H })).json(), made = []; assert.equal((await setup()).saved, null, "this person already has a report of this type");
async function page(width, change = (j) => j) {
  const c = await b.newContext({ viewport: { width, height: 844 } }), p = await c.newPage(); p.setDefaultTimeout(60000); p.errors = []; p.on("pageerror", (e) => p.errors.push(e.message.slice(0, 160)));
  await p.route("**/*", async (r) => { const u = new URL(r.request().url()), go = { headers: { ...r.request().headers(), authorization: `Bearer ${t}` } }; if (u.pathname === "/auth/me") return r.fulfill({ json: { person: { tenant: "HCMDEMO", sub: k.sub, name: "state", username: "state", roles: ["state"], areas: k.areas ?? [] } } });
    if (u.pathname !== "/api/setup" && u.pathname !== "/api/draft") return r.continue(go); const a = await r.fetch({ ...go, timeout: 60000 }), j = await a.json(); if (j.saved?.id && u.pathname === "/api/draft") made.push(j.saved.id); return r.fulfill({ response: a, json: change(j) }); });
  await p.goto(`${AT}/#/reports/${TYPE}`); await p.locator(".dg-actionbar").waitFor(); return p;
}
const filled = (p) => p.evaluate(() => { const main = getComputedStyle(document.querySelector(".dg-actionbar .dg-btn-primary")).backgroundColor; return [...document.querySelectorAll("button, a.dg-btn")].filter((x) => x.offsetParent && getComputedStyle(x).backgroundColor === main).map((x) => x.innerText); });
try {
  for (const width of [1366, 390]) {
    const p = await page(width), del = p.getByRole("button", { name: "Delete Draft" }); assert.equal(await del.count(), 0, "nothing saved, nothing to delete");
    await p.getByRole("button", { name: "Save as Draft" }).click(); await del.waitFor(); await p.screenshot({ path: `${OUT}/draft-${width}.png` }); let asked = ""; const id = (await setup()).saved.id;
    p.once("dialog", (d) => { asked = d.message(); void d.dismiss(); }); await del.click(); await p.waitForTimeout(800); assert.match(asked, /^Delete this draft of/); assert.equal((await setup()).saved?.id, id, "No means no");
    p.once("dialog", (d) => d.accept()); await del.click(); await p.getByText("Not saved yet.").waitFor(); assert.equal((await setup()).saved, null); assert.equal(await del.count(), 0); assert.deepEqual(p.errors, []); console.log("ok    a draft is saved and deleted,", width); await p.context().close();
  }
  const p = await page(1366, (j) => ({ ...j, editText: true })), edit = p.getByRole("button", { name: "Edit Text" }); await edit.click(); await p.locator('[aria-pressed="true"]', { hasText: "Edit Text" }).waitFor(); await p.mouse.move(5, 400); await p.waitForTimeout(500);
  assert.equal((await filled(p)).length, 1, `filled: ${await filled(p)}`); await p.screenshot({ path: `${OUT}/editing.png` }); console.log("ok    one filled button while texts are edited"); await p.context().close();
  // The sharing service asks because of a typed number: a no sends nothing on, a yes sends exactly these words along, with the draft that is already there.
  for (const yes of [false, true]) { const q = await page(1366), sent = []; await q.route("**/api/draft", (r) => { const b = r.request().postDataJSON(); sent.push(b); return b.typedOk ? r.fulfill({ json: { saved: { id: "r_x", version: 2 }, plan: false } }) : r.fulfill({ status: 422, json: { error: { code: "TYPED_NUMBERS", message: "Your words hold a number you typed." }, saved: { id: "r_x", version: 1 }, texts: [{ at: "title", text: "61 teams" }] } }); });
    let asked = ""; q.once("dialog", (d) => { asked = d.message(); void (yes ? d.accept() : d.dismiss()); }); await q.getByRole("button", { name: "Save as Draft" }).click(); await q.locator("main").getByText(yes ? "Saved as a draft" : "Your words hold a number you typed.").first().waitFor(); assert.ok(asked.includes("61 teams"), asked); assert.equal(sent.length, yes ? 2 : 1); if (yes) { assert.deepEqual(sent[1].typedOk, ["61 teams"]); assert.deepEqual(sent[1].saved, { id: "r_x", version: 1 }); } await q.context().close(); }
  console.log("ok    typed numbers: a no, and a yes");
  const o = await page(1366, (j) => ({ ...j, lastDays: [] }));
  assert.equal(await o.getByRole("button", { name: "Send Report" }).count() + await o.getByRole("button", { name: "Schedule Report" }).count(), 1); await o.screenshot({ path: `${OUT}/over.png` });
  await o.getByRole("button", { name: /Cadence|When/ }).first().click(); const how = o.getByLabel("How often"); await how.waitFor(); assert.deepEqual(await how.locator("option").allInnerTexts(), ["Once, now"]); assert.ok((await o.locator("main").innerText()).includes("This campaign is over")); assert.deepEqual(o.errors, []); await o.screenshot({ path: `${OUT}/over-when.png` }); console.log("ok    a campaign that is over");
  // The address changes after the first drawing and before the page listens: it follows all the same.
  const c = await b.newContext(), e = await c.newPage(); await e.route("**/*", (r) => (new URL(r.request().url()).pathname === "/auth/me" ? r.fulfill({ json: { person: { tenant: "HCMDEMO", sub: k.sub, name: "state", username: "state", roles: ["state"], areas: k.areas ?? [] } } }) : r.continue({ headers: { ...r.request().headers(), authorization: `Bearer ${t}` } })));
  await e.addInitScript((to) => { const real = window.addEventListener; window.addEventListener = function (what, ...a) { if (what === "hashchange") history.replaceState(null, "", to); return real.call(window, what, ...a); }; }, `#/reports/${TYPE}`);
  await e.goto(`${AT}/#/reports`); await e.locator(".dg-actionbar").waitFor({ timeout: 30000 }); console.log("ok    an address changed too early is still followed");
} finally { await b.close(); for (const id of made) await fetch(`${AT}/api/draft/remove`, { method: "POST", headers: H, body: JSON.stringify({ id }) }); }
console.log("all passed");
