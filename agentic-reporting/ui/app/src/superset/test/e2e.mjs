// In a browser: draft, line, brought figures, definition, share, update, refusals. Starts its own stand-in bridge and its own copy of v1
// (from DIST), both on 127.0.0.1. node src/superset/test/e2e.mjs
import { spawn } from "node:child_process"; import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
import { launch } from "../../../test/browser.mjs";
const here = path.dirname(fileURLToPath(import.meta.url)), app = process.env.V1 ?? path.resolve(here, "../../.."), OUT = process.env.OUT; if (OUT) fs.mkdirSync(OUT, { recursive: true });
const A = "http://127.0.0.1:18518", B = "http://127.0.0.1:18521", id = (c) => c.repeat(40);
const kids = [spawn(process.execPath, [here + "/fake-bridge.mjs"], { stdio: "inherit" }), spawn(process.execPath, ["server/server.mjs"], { cwd: app, env: { ...process.env, HOST: "127.0.0.1", PORT: "18518", BRIDGE: B, SUPERSET: B }, stdio: ["ignore", "ignore", "inherit"] })];
let bad = 0, n = 0; const ok = (x, w) => { n++; if (!x) bad++; console.log(x ? "ok  " : "FAIL", w); };
const up = async (u) => { for (let i = 0; i < 80; i++) { if (await fetch(u).then((r) => r.ok).catch(() => 0)) return; await new Promise((r) => setTimeout(r, 250)); } throw new Error("not up " + u); };
const b = await launch();
try {
  await up(B + "/facts"); await up(A + "/"); const facts = await (await fetch(B + "/facts")).json(), con = [];
  const open = async (ticket, person, w = 1440, h = 1000) => {
    const x = await b.newContext({ viewport: { width: w, height: h }, acceptDownloads: true });
    await x.addCookies([...(ticket ? [{ name: "hack_bridge", value: ticket, url: A }] : []), { name: "other", value: "private", url: A }]);
    await x.addInitScript((p) => { if (!localStorage.getItem("cr.person")) localStorage.setItem("cr.person", JSON.stringify(p)); }, person);
    const p = await x.newPage(); p.setDefaultTimeout(15000); p.on("console", (m) => m.type() === "error" && !/status of 40[134]|status of 410/.test(m.text()) && con.push(m.text() + " " + (m.location().url ?? ""))); p.on("pageerror", (e) => con.push(String(e.stack).slice(0, 300))); return p;
  };
  const shot = (p, f) => OUT && p.screenshot({ path: `${OUT}/${f}.png` });
  const settled = (p) => p.waitForFunction(() => document.querySelector(".editor .sec") && !document.querySelector(".editor .skeleton, .editor .stale"), null, { timeout: 20000 });
  const has = (p, w) => p.waitForFunction((x) => document.querySelector(".paper")?.innerText.includes(x), w, { timeout: 10000 }).then(() => true, () => false);
  const text = (p, s) => p.locator(s).first().innerText();

  // nobody else pays for this code
  { const p = await open("", "district"), got = []; p.on("request", (r) => got.push(r.url())); await p.goto(A + "/#/reports"); await p.waitForTimeout(3000); ok(got.some((u) => /\/assets\//.test(u)) && !(await Promise.all(got.filter((u) => /assets\/.*js/.test(u)).map((u) => fetch(u).then((r) => r.text())))).some((t) => t.includes("From the Superset dashboard")), "the code is not fetched until a Superset report opens"); await p.context().close(); }
  // refusals, each in a plain sentence, and no draft on screen
  for (const [tick, d, re, w] of [["district", id("e"), /has expired/, "expired"], ["district", id("b"), /made by someone else/, "someone else's"], ["district", id("c"), /no such draft/, "unknown"], ["", id("a"), /Sign in to Superset first/, "not signed in"]]) {
    const p = await open(tick, "district"); await p.goto(`${A}/#/reports?draft=${d}`); const t = await p.getByText(re).first().waitFor().then(() => true, () => false); ok(t && !(await p.locator(".editor").count()), `${w}: plain message, nothing opened`); if (w === "expired") await shot(p, "expired"); await p.context().close();
  }
  const p = await open("district", "district"); await p.goto(`${A}/#/reports?draft=${id("a")}`); await settled(p); await p.waitForTimeout(800);
  ok(!/draft=/.test(p.url()), "the draft's id leaves the address"); await shot(p, "draft");
  ok(/From the Superset dashboard Ward check/.test(await text(p, ".ss-line")), "the line names the dashboard"); ok((await p.locator(".ss-line a").getAttribute("href")) === B + "/superset/dashboard/1/", "and links back");
  const page = await text(p, ".paper");
  ok(page.replace(/,/g, "").includes(String(facts.total)), `our own data answers the known part (${facts.total})`); ok(page.includes("43.2%"), "a figure only Superset has: 43.2%"); ok(page.includes("1,234") && page.includes("<img src=x"), "a bar chart of them, with text from outside shown as text");
  ok(/From Superset, read/.test(page) && /shown as bars/.test(page), "labelled with the source and why it looks different"); ok(/Live clock\s+This chart is only on the Superset dashboard. It isn’t in this report: it is a plug-in/.test(page), "a chart that can't be drawn keeps its place and says so");
  await p.locator(".ss-line .link", { hasText: "See what changed" }).click(); const dl = await text(p, "dialog"); ok(/Left out[\s\S]*Live clock[\s\S]*Changed[\s\S]*pie[\s\S]*Kept[\s\S]*Children treated/.test(dl), "left out, changed and kept are listed"); await shot(p, "what-changed"); await p.keyboard.press("Escape");
  await p.locator(".sec", { hasText: "Marked twice" }).locator(".fig-v").click(); const tab = p.getByRole("tab", { name: "How is this counted?" }); if (await tab.count()) await tab.click(); const how = await text(p, ".panel"); ok(/SUM\(marked_twice\) \/ COUNT\(\*\)/.test(how) && /Superset’s own definition/.test(how) && /Campaign: SMC 2026/.test(how), "How is this counted? gives Superset's own definition and filters"); await shot(p, "counted");
  // my words, and a part of my own taken out
  await p.getByRole("tab", { name: "Change" }).click(); await p.locator(".sec", { hasText: "Conclusion" }).last().click(); await p.locator(".panel textarea").first().fill("My own conclusion."); await p.waitForTimeout(300);
  // partner copy leaves them out
  await p.getByRole("button", { name: /^Partner (copy|version)$/ }).click(); await p.waitForTimeout(1600); const pc = await text(p, ".paper"); ok(!pc.includes("43.2%") && !pc.includes("1,234") && !pc.includes("My own conclusion"), "the partner version leaves out Superset's figures and the words drafted from them"); await p.getByRole("button", { name: /^Internal (copy|version)$/ }).click(); await settled(p);
  // save, reopen, share menu
  const title = "Journey test superset " + Date.now().toString(36); await p.locator(".bar-title input").fill(title); await p.locator(".edbar").getByRole("button", { name: "Save", exact: true }).click(); await p.locator("dialog").getByRole("button", { name: /^Save/ }).last().click(); await p.waitForURL(/#\/report\//); const rid = p.url().split("/report/")[1];
  await p.reload(); await settled(p); ok(await has(p, "43.2%") && await p.locator(".ss-line").count(), "saved and opened again, with its figures and its line");
  await p.locator(".edbar").getByRole("button", { name: /^(Share|Send)$/ }).click(); const chk = p.getByRole("button", { name: /I have checked|Carry on/ }); await chk.waitFor(); await p.waitForFunction(() => [...document.querySelectorAll("dialog button")].some((x) => /I have checked|Carry on/.test(x.textContent) && !x.disabled)); await chk.click(); const os = p.locator("dialog a", { hasText: "Open in Superset" }); await os.waitFor(); ok((await os.getAttribute("href")) === B + "/superset/dashboard/1/", "Open in Superset is in the Share window"); await shot(p, "share"); await p.keyboard.press("Escape");
  ok(!(await p.locator(".ss-news").count()), "no prompt while the dashboard is the same");
  // the dashboard moves on
  await fetch(B + "/set", { method: "POST", body: JSON.stringify({ v: 2, day: 11 }) }); await p.reload(); await settled(p); await p.locator(".ss-news").waitFor(); ok(/dashboard has changed. Update the report\?/.test(await text(p, ".ss-news")), "the dashboard has changed: update?"); await shot(p, "changed");
  await p.locator(".ss-news button", { hasText: "Update" }).click(); await p.getByText("Updated from the dashboard.").waitFor(); await settled(p); const upd = await text(p, ".paper"); await shot(p, "updated");
  ok(upd.includes("56.8%") && !upd.includes("43.2%"), "figures are the new ones"); ok(upd.includes("My own conclusion.") && !upd.includes("The first conclusion"), "my words stayed"); ok(upd.includes("Visits logged each day") && !upd.includes("Visits logged by ward") && upd.includes("Children marked twice"), "parts follow the dashboard: one new, one gone, one renamed"); ok(p.url().endsWith("/report/" + rid), "in the same saved report, not a copy"); ok(/Your words stayed in “Conclusion”/.test(await text(p, ".ss-lines")), "and it says what it did");
  ok(!(await p.locator(".ss-news").count()), "the prompt is gone"); await p.locator(".ss-lines .link", { hasText: "Undo" }).click(); ok(await has(p, "43.2%"), "Undo brings the report back");
  // dismiss lasts
  await p.locator(".ss-line .ss-end").last().click(); await p.waitForTimeout(200); ok(!(await p.locator(".ss-line", { hasText: "From the Superset dashboard" }).count()), "the line can be hidden");
  // someone in another area can't see figures read for this one, in the page
  const seen = await (await fetch(B + "/seen")).json(); ok(seen.some((s) => s.p.startsWith("/api/") && s.cookie) && !seen.some((s) => s.p.startsWith("/api/") && /other=/.test(s.cookie)), "only the bridge's own ticket is passed on");
  // shared with someone in a smaller area, and with someone above
  const api = (who, path, body) => fetch((process.env.SHARE_URL ?? "http://127.0.0.1:8515") + path, { method: "POST", headers: { "content-type": "application/json", "x-demo-role": who.split("-")[0], "x-demo-person": who }, body: JSON.stringify(body) }).then((r) => r.status);
  for (const to of ["supervisor", "state"]) { const st = await api("district", "/shares", { reportId: rid, channel: "app", with: [{ person: to }], note: "" }); if (st >= 300) console.log("      share answered", st); }
  { const s = await open("", "supervisor"); await s.goto(`${A}/#/report/${rid}`); await settled(s); const t = await s.locator(".paper").innerText(); ok(/not open to you/.test(t) && !/43\.2%|56\.8%/.test(t), "a supervisor in the district is told the figures aren't open to them"); await s.locator(".ss-line", { hasText: "can update it" }).waitFor(); ok(!(await s.locator(".ss-news").count()), "and isn't offered an update of someone else's report"); await shot(s, "withheld"); await s.context().close(); }
  { const s = await open("", "state"); await s.goto(`${A}/#/report/${rid}`); await settled(s); ok(await has(s, "43.2%"), "the state above the district sees them"); await s.context().close(); }
  // SQL never reaches a partner's browser
  const j = await (await fetch(`${A}/from-superset/draft/${id("a")}?role=partner`, { headers: { cookie: "hack_bridge=district", "x-demo-role": "partner", "x-demo-person": "partner" } })).text(); ok(!/secret_table|COUNT\(/.test(j) && /Worked out in Superset/.test(j), "no SQL for a partner"); 
  const m = await open("district", "district", 390, 844); await fetch(B + "/set", { method: "POST", body: JSON.stringify({ v: 1, day: 10 }) }); await m.goto(`${A}/#/reports?draft=${id("a")}`); await settled(m); await m.waitForTimeout(500); ok(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "fits a phone"); await shot(m, "phone");
  await fetch(`${process.env.SHARE_URL ?? "http://127.0.0.1:8515"}/reports/${rid}`, { method: "DELETE", headers: { "x-demo-role": "district", "x-demo-person": "district" } });
  ok(!con.length, "no console errors"); con.slice(0, 5).forEach((x) => console.log("     ", x));
} catch (e) { bad++; console.log("FAIL", String(e.message).slice(0, 700)); if (OUT) for (const c of b.contexts()) for (const p of c.pages()) await p.screenshot({ path: OUT + "/fail.png" }).catch(() => {}); }
finally { await b.close(); kids.forEach((k) => k.kill()); } console.log(`${n - bad} of ${n}`); process.exit(bad ? 1 : 0);
