// The real thing: the same figures on a Superset dashboard with a filter set, in the report, in the PDF and in Excel; a chart that can't be
// drawn; someone who may not see the dashboard; and the dashboard changing afterwards. Sign-ins come from the environment, never printed.
//   SS_USER SS_PASS     a made-up person who may see the dashboard
//   SS_USER2 SS_PASS2   one who may not (optional: that check is then marked as not run)
//   SS_CHANGE           a shell command that changes the dashboard (optional, likewise)
//   SS_URL SS_DASH SS_FILTER=State=Zemebodor APP OUT
import { execFileSync, execSync } from "node:child_process"; import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { fileURLToPath } from "node:url";
import { launch } from "../../../test/browser.mjs";
const E = process.env, URL_ = E.SS_URL ?? process.env.TRIAL_SUPERSET_URL ?? "http://127.0.0.1:8530", DASH = E.SS_DASH ?? "1", FILTER = (E.SS_FILTER ?? "State=Zemebodor").split("="), APP = (E.APP ?? process.env.APP_URL ?? "http://127.0.0.1:8518").replace(/\/$/, ""), OUT = E.OUT ?? fs.mkdtempSync(path.join(os.tmpdir(), "ss-"));
const here = path.dirname(fileURLToPath(import.meta.url)), PY = path.resolve(here, "../../../../../services/export/.venv/bin/python");
if (!E.SS_USER || !E.SS_PASS) { console.log("Set SS_USER and SS_PASS."); process.exit(2); } fs.mkdirSync(OUT, { recursive: true });
let bad = 0, left = 0; const ok = (x, w) => { if (!x) bad++; console.log(x ? "ok  " : "FAIL", w); return !!x; }, skip = (w) => { left++; console.log("NOT RUN", w); };
const b = await launch();
const person = async (user, pass) => {
  const x = await b.newContext({ viewport: { width: 1440, height: 1200 }, acceptDownloads: true }), p = await x.newPage(); p.setDefaultTimeout(30000);
  await p.goto(`${URL_}/login/`); await p.locator("input[name=username], #username").first().fill(user); await p.locator("input[type=password]").first().fill(pass); await p.locator("button[type=submit], input[type=submit], button:has-text('Sign in')").first().click(); await p.waitForURL((u) => !/\/login/.test(u.pathname)); return p;
};
const shot = (p, f) => p.screenshot({ path: `${OUT}/${f}.png` });
const open = async (p) => { await p.goto(`${URL_}/superset/dashboard/${DASH}/`); };
const num = (s) => { const m = /(-?[\d.,]+)\s*([kM%]?)/.exec(s ?? ""); if (!m) return null; const u = { k: 1e3, M: 1e6, "%": 0.01 }[m[2]] ?? 1; return { v: Number(m[1].replace(/,/g, "")) * u, half: 10 ** -(m[1].split(".")[1]?.length ?? 0) * u / 2 }; };
const near = (a, c) => a && c && Math.abs(a.v - c.v) <= Math.max(a.half, c.half) * 1.0001;
const settled = async (p) => { await p.waitForSelector(".ss-line", { timeout: 60000 }); await p.waitForFunction(() => document.querySelector(".editor .sec") && !document.querySelector(".editor .skeleton, .editor .stale"), null, { timeout: 60000 }); await p.waitForTimeout(1200); };
try {
  // 1. The dashboard, with the filter set the way a person sets it.
  const p = await person(E.SS_USER, E.SS_PASS); await open(p); const big = p.locator(".superset-legacy-chart-big-number .header-line"); await big.first().waitFor({ timeout: 60000 });
  const box = p.locator("[data-test='filter-control-name'], .filter-control-name", { hasText: FILTER[0] }).first().locator("xpath=ancestor::*[.//*[contains(@class,'ant-select')]][1]").locator(".ant-select").first();
  const figures = () => p.locator(".dashboard-component-chart-holder").evaluateAll((l) => l.map((c) => [c.querySelector("[data-test='slice-header'] .header-title, .header-title, [data-test='editable-title']")?.textContent?.trim(), c.querySelector(".superset-legacy-chart-big-number .header-line")?.textContent?.trim()]).filter((r) => r[0] && r[1]));
  const before = await figures(); await box.click(); await p.keyboard.type(FILTER[1], { delay: 30 }); await p.locator(".ant-select-item-option", { hasText: FILTER[1] }).first().click(); await p.keyboard.press("Escape"); await p.locator("[data-test='filter-bar__apply-button']").click(); await p.waitForTimeout(6000);
  const seen = await figures(); ok(JSON.stringify(seen) !== JSON.stringify(before), `the filter ${FILTER.join(" = ")} changes the dashboard`); await shot(p, "real-1-dashboard");
  // 2. The button, and the report on screen.
  await p.getByRole("button", { name: /Make a report/ }).or(p.getByText("Make a report")).first().click(); await p.waitForURL(/#\/reports/, { timeout: 90000 });
  const id = /draft=([a-f0-9]+)/.exec(p.url())?.[1]; if (!p.url().startsWith(APP) && id) await p.goto(`${APP}/#/reports?draft=${id}`); await settled(p); await shot(p, "real-2-report");
  const read = () => p.locator(".kpis .sec").evaluateAll((l) => l.map((s) => ({ title: s.querySelector("h2,h3")?.textContent?.trim(), v: s.querySelector(".fig-v")?.firstChild?.textContent?.trim(), theirs: /From Superset/.test(s.textContent) }))), rep = await read();
  const page = await p.locator(".paper").innerText(), out = page.match(/[^\n]+\n+This chart is only on the Superset dashboard[^\n]*/g) ?? []; ok(out.length, `a chart that can't be drawn says so in its place: ${out.map((x) => x.replace(/\s+/g, " ")).join(" | ") || "none"}`);
  // 3. The files, from the app's own Download menu.
  const file = async (label, ext) => { const got = p.waitForEvent("download", { timeout: 115000 }); got.catch(() => {}); await p.getByRole("button", { name: /^Download/ }).click(); await p.locator(".pop button", { hasText: label }).first().click(); const go = p.locator("dialog[open] button", { hasText: /anyway|Download/i }).first(); await Promise.race([got, go.waitFor({ timeout: 20000 }).then(() => go.click()).catch(() => {})]); const f = path.join(OUT, `report.${ext}`); await (await got).saveAs(f); return f; };
  const pdf = execFileSync("pdftotext", ["-layout", await file("PDF", "pdf"), "-"], { encoding: "utf8", maxBuffer: 1e8 }), xl = Object.values(JSON.parse(execFileSync(PY, [here + "/figures.py", await file("Excel", "xlsx")], { encoding: "utf8", maxBuffer: 1e8 })));
  const inPdf = (t, v) => { for (let i = pdf.indexOf(t); i >= 0; i = pdf.indexOf(t, i + 1)) if (pdf.slice(i, i + 900).includes(v)) return true; return false; };
  const inXl = (t, a) => xl.some((s) => s.text.includes(t) && s.numbers.some((n) => near({ v: n, half: 0 }, a)));
  let n = 0, theirs = 0, both = 0; console.log("\n     figure | dashboard | report | PDF | Excel | from");
  for (const [t, d] of seen) { const r = rep.find((x) => x.title === t); if (!r) { console.log(`     ${t} | ${d} | not a number in the report`); continue; } const A = near(num(d), num(r.v)), P = inPdf(t, r.v), X = inXl(t, num(r.v)); console.log(`     ${t} | ${d} | ${r.v} | ${P ? "same" : "MISSING"} | ${X ? "same" : "MISSING"} | ${r.theirs ? "only Superset" : "our data service too"}`); if (ok(A && P && X, `${t} agrees in all four`)) { n++; r.theirs ? theirs++ : both++; } }
  ok(n >= 5, `${n} figures agree in all four (five wanted)`); ok(theirs, `${theirs} of them only Superset has`); ok(both, `${both} of them our data service has too`);
  // 4. Someone who may not see the dashboard.
  if (E.SS_USER2 && E.SS_PASS2) {
    const q = await person(E.SS_USER2, E.SS_PASS2); await open(q); await q.waitForTimeout(5000); await shot(q, "real-3-no-access-dashboard"); ok(!(await q.locator(".superset-legacy-chart-big-number .header-line").count()), "someone without access sees no figures on the dashboard");
    await q.goto(`${APP}/#/reports?draft=${id}`); await q.getByText(/made by someone else|Sign in to Superset first|can't read this dashboard/).first().waitFor(); await q.waitForTimeout(300); ok(!(await q.locator(".editor").count()), "and the link to the draft gives them a sentence, not the report"); await shot(q, "real-4-no-access-report"); await q.context().close();
  } else skip("someone who may not see it: set SS_USER2 and SS_PASS2");
  // 5. The dashboard changes afterwards.
  if (E.SS_CHANGE) {
    const title = "Journey test superset " + Date.now().toString(36); await p.locator(".bar-title input").fill(title); await p.locator(".sec", { hasText: "Conclusion" }).last().click(); await p.locator(".panel textarea").first().fill("My own conclusion."); await p.locator(".edbar").getByRole("button", { name: "Save", exact: true }).click(); await p.locator("dialog").getByRole("button", { name: /^Save/ }).last().click(); await p.waitForURL(/#\/report\//); const rid = p.url().split("/report/")[1];
    execSync(E.SS_CHANGE, { stdio: "ignore", timeout: 60000 }); await p.reload(); await settled(p); await p.locator(".ss-news").waitFor(); const same = await read(); ok(rep.every((r) => same.some((s) => s.title === r.title && s.v === r.v)), "after the change the report keeps its figures and asks first"); await shot(p, "real-5-changed");
    await p.locator(".ss-news button", { hasText: "Update" }).click(); await Promise.any([p.waitForURL(/draft=[a-f0-9]+/, { timeout: 90000 }), p.getByText("Updated from the dashboard.").waitFor({ timeout: 90000 })]); if (!p.url().startsWith(APP)) { const d2 = /draft=([a-f0-9]+)/.exec(p.url())?.[1]; await p.goto(`${APP}/#/reports?draft=${d2}`); }
    await p.getByText("Updated from the dashboard.").waitFor({ timeout: 60000 }); await settled(p); ok((await p.locator(".paper").innerText()).includes("My own conclusion."), `updated, my words kept: ${(await p.locator(".ss-lines").innerText()).replace(/\s+/g, " ")}`); ok(p.url().endsWith(rid), "in the same saved report"); await shot(p, "real-6-updated");
    const who = await p.evaluate(() => JSON.parse(localStorage.getItem("cr.person"))); await fetch(`${process.env.SHARE_URL ?? "http://127.0.0.1:8515"}/reports/${rid}`, { method: "DELETE", headers: { "x-demo-role": who.replace(/-\d$/, ""), "x-demo-person": who } });
  } else skip("the dashboard changing: set SS_CHANGE");
} catch (e) { bad++; console.log("FAIL", String(e.message).slice(0, 500)); for (const c of b.contexts()) for (const [i, q] of c.pages().entries()) await shot(q, "real-fail-" + i).catch(() => {}); }
await b.close(); console.log(bad ? `${bad} failed` : left ? "what ran agrees" : "all agree", OUT); process.exit(bad ? 1 : 0);
