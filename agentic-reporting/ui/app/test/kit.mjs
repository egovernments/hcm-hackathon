// What every journey needs: a page as one person, a tally, and a clean-up that leaves nothing behind.
import { launch } from "./browser.mjs";
import { execFileSync } from "node:child_process"; import fs from "node:fs"; import path from "node:path";
export const APP = process.env.APP ?? `${process.env.APP_URL ?? "http://127.0.0.1:8518"}/`, LENS = process.env.TRUTH ?? process.env.DATA_URL ?? "http://127.0.0.1:8535", SHARE = process.env.SHARE_AT ?? process.env.SHARE_URL ?? "http://127.0.0.1:8515", MAIL = process.env.INBOX_URL ?? "http://127.0.0.1:8516";
export const OUT = process.env.OUT ?? "/tmp/hcm-app/files"; fs.mkdirSync(OUT, { recursive: true });
export const AREA = { national: [], state: ["Zemebodor"], district: ["Zemebodor", "Belepim"], supervisor: ["Zemebodor", "Belepim", "Triavizu"], partner: ["Zemebodor"], analyst: ["Zemebodor"] };
/** Marked as a test, so Home leaves its messages out for everyone. */
/** RUN=name keeps two test runs on one sharing service apart: each clears away only its own reports. */
export const own = (t) => process.env.RUN ? t.replace(/^Journey test (?!run-)/, `Journey test run-${process.env.RUN} `) : t;
export const TITLE = (x) => own(`Journey test ${x} ${Date.now().toString(36)}`);
export async function start(name) {
  const t0 = Date.now(), bad = []; let n = 0; const b = await launch(), con = []; // Chrome drops requests when this shared machine starts a container; the app must recover, so they are no errors
  const ok = (x, w) => { n++; if (!x) bad.push(w); console.log(`${x ? "ok  " : "FAIL"} ${name}: ${w} (${((Date.now() - t0) / 1000).toFixed(0)}s)`); };
  const page = async (person, width = 1440, height = 900) => {
    const x = await b.newContext({ viewport: { width, height }, acceptDownloads: true, hasTouch: width < 800 });
    await x.addInitScript((p) => { try { localStorage.getItem("cr.person") ?? localStorage.setItem("cr.person", JSON.stringify(p)); } catch {} }, person);
    const p = await x.newPage(); p.setDefaultTimeout(15000); p.on("console", (m) => { if (m.type() !== "error") return; if (/ERR_NETWORK_CHANGED/.test(m.text())) return; if (/\/auth\/me$/.test(m.location().url ?? "")) return; /* "nobody is signed in" */ con.push(`${person}: ${m.text()} ${m.location().url ?? ""}`); }); p.on("pageerror", (e) => con.push(`${person}: ${String(e.stack).slice(0, 300)}`)); return p;
  };
  const step = async (w, f, p) => { try { ok((await f()) !== false, w); } catch (e) { ok(false, `${w}: ${String(e.message).split("\n")[0].slice(0, 200)}`); await p?.screenshot({ path: `${OUT}/fail-${name}.png` }).catch(() => {}); } };
  const end = async (allow = []) => { const c = con.filter((x) => !allow.some((a) => a.test(x))); ok(!c.length, "no console errors"); c.slice(0, 5).forEach((x) => console.log("      ", x)); await b.close(); console.log(`== ${name}: ${n - bad.length} of ${n}`); process.exitCode = bad.length ? 1 : 0; };
  return { ok, page, step, end };
}
export const api = async (person, url, method = "GET", body) => { const r = await fetch(SHARE + url, { method, headers: { "x-demo-role": person.split("-")[0], "x-demo-person": person, ...(body ? { "content-type": "application/json" } : {}) }, body: body && JSON.stringify(body) }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
export const lens = async (measure, person, extra = [], campaign = "SMC 2026") => { const f = ["state", "lga", "ward"].map((d, i) => AREA[person][i] && { dimension: d, op: "eq", value: AREA[person][i] }).filter(Boolean); const r = await (await fetch(`${LENS}/api/campaign/query`, { method: "POST", headers: { "content-type": "application/json", "x-demo-role": "national", "x-demo-person": "national" }, body: JSON.stringify({ now: "2026-09-01T00:00:00Z", queries: { a: { kind: "value", measure, filters: [{ dimension: "campaign", op: "eq", value: campaign }, ...f, ...extra] } } }) })).json(); const x = r.results.a; if (!x.ok) throw new Error(JSON.stringify(x)); return x.data.rows[0].value; };
export const settled = (p) => p.waitForFunction(() => document.querySelector(".editor .sec") && !document.querySelector(".editor .skeleton, .editor .stale"), null, { timeout: 20000 });
export const wipe = async (person, title) => { title = own(title); for (const k of ["reports", "templates"]) { const d = await api(person, `/${k}?mine=1`); for (const r of (d[k] ?? []).filter((r) => r.title.includes(title))) await api(person, `/${k}/${r.id}`, "DELETE"); } };
export const save = async (p, title) => { await p.locator(".bar-title input").fill(title); await p.locator(".edbar").getByRole("button", { name: "Save", exact: true }).click(); await p.locator("dialog").getByRole("button", { name: /^Save/ }).last().click(); await p.waitForURL(/#\/report\//); return p.url().split("/report/")[1]; };
export const get = async (p, label, name) => { const direct = p.getByRole("button", { name: "Download" }).first(); /* on a phone it is behind the three dots */ if (await direct.isVisible().catch(() => false)) await direct.click(); else await behind(p, "Download"); const d = p.waitForEvent("download", { timeout: 45000 }); await p.locator(".pop button", { hasText: label }).first().click(); const x = await d, dir = path.join(OUT, name + "-" + Date.now()); fs.mkdirSync(dir, { recursive: true }); const f = path.join(dir, x.suggestedFilename().replace(/[^\w.-]/g, "_")); await x.saveAs(f); return f; };
/** Ticks a whole team in the Send window. */
export const whole = async (p, role) => { const g = { national: /national/i, state: /state/i, district: /district/i, supervisor: /supervisor/i, partner: /partner/i, analyst: /analyst/i }[role]; await p.locator(".who-group").first().waitFor(); await p.locator(".who-group > .tick").filter({ hasText: g }).first().locator("input").check(); };
/** Our reports' names hold digits, so a reader who sees less than the writer is asked about, once. Says yes, but only if it is the name that is shown. */
export const agree = async (p, title) => { const box = p.locator("dialog fieldset.ask-typed"); await p.waitForTimeout(150); if (!await box.count()) return; if (!(await box.innerText()).includes(title)) throw new Error("asked about something else"); await box.locator("input").check(); };
/** Words inside an Office file: its parts are XML in a zip. */
export const words = (f) => { const list = execFileSync("unzip", ["-Z1", f], { encoding: "utf8" }).split("\n").filter((x) => /^(word\/(document|header|footer)|ppt\/slides\/slide|xl\/(sharedStrings|worksheets\/sheet|workbook|charts\/)|ppt\/charts\/chart|word\/charts\/chart)/.test(x) && x.endsWith(".xml")); const xml = list.map((x) => execFileSync("unzip", ["-p", f, x], { encoding: "utf8", maxBuffer: 1e8 })).join("\n"); return { list, xml, text: xml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ") }; };

/** Reports shows six first; this opens the full list. */
export const every = async (p) => { const b = p.getByRole("button", { name: /^All \d+ reports$/ }); await p.locator(".rl li").first().waitFor(); if (await b.count()) await b.click(); };
/** An action behind the three dots of the editor. */
export const behind = async (p, name) => { await p.locator(".edbar").getByRole("button", { name: "More", exact: true }).click(); await p.locator(".pop .menu button", { hasText: name }).click(); };
