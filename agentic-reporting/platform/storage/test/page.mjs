// The Parquet page in a real browser, with pictures and times.   node test/page.mjs FILE.parquet [prefix]
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs"; import { homedir } from "node:os"; import { join } from "node:path";
const root = join(import.meta.dirname, "../../.."), [file, pre = "files"] = process.argv.slice(2), dir = join(import.meta.dirname, "../shots"); mkdirSync(dir, { recursive: true });
const { chromium } = createRequire(join(root, "lenspack/node_modules/.pnpm/playwright@1.63.0/node_modules/playwright/package.json"))("playwright");
const b = await chromium.launch({ executablePath: process.env.CHROME ?? join(homedir(), ".cache/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell") }), pg = await b.newPage({ viewport: { width: 1360, height: 900 } }), bad = [], out = {}, outside = new Set();
pg.setDefaultTimeout(+(process.env.WAIT ?? 280_000)); const shot = (n) => pg.screenshot({ path: join(dir, `${pre}-${n}.png`), fullPage: true });
pg.on("console", (m) => ["error", "warning"].includes(m.type()) && bad.push(m.text().slice(0, 300))); pg.on("pageerror", (e) => bad.push(String(e).slice(0, 300)));
pg.on("request", (r) => { const h = new URL(r.url()).host; if (h && !h.startsWith("127.0.0.1")) outside.add(new URL(r.url()).origin); });
process.on("uncaughtException", async (e) => { console.log(String(e).slice(0, 300), JSON.stringify(out), bad, [...outside]); await shot("x").catch(() => {}); process.exit(1); });
const answered = () => pg.waitForFunction(() => document.querySelector("#answer .dg-hint, #answer .dg-alert")), last = () => pg.evaluate(() => window.lastAnswer);
await pg.goto(`${process.env.FILES_URL ?? "http://127.0.0.1:8528"}/`); await pg.click(".dg-btn-primary"); await pg.fill("#username", "analyst"); await pg.fill("#password", execFileSync(join(root, "platform/identity/identity"), ["password", "HCMDEMO", "analyst"], { encoding: "utf8" }).trim()); await pg.click("#kc-login");
await pg.waitForSelector("text=Campaign datasets"); await shot("1-start");
let t = Date.now(); await pg.setInputFiles("#file", file); await pg.waitForSelector("#answer"); out.chosen_to_columns_ms = Date.now() - t; await answered(); out.chosen_to_answer_ms = Date.now() - t; Object.assign(out, { timings: await pg.evaluate(() => window.timings), browser_answer: await last() }); await shot("2-in-the-browser");
await pg.click("text=Keep this file"); await pg.waitForSelector("text=Make a report"); await answered(); Object.assign(out, { keep: await pg.evaluate(() => window.keepTimings), server_answer: await last() });
await pg.click("text=Make it a dataset"); await pg.waitForSelector("text=It is a dataset now"); out.dataset = await pg.textContent("[data-kind=success] p"); await pg.click(".ask .dg-btn"); await pg.waitForFunction(() => /ClickHouse/.test(document.querySelector("#answer .dg-hint")?.textContent)); out.clickhouse_answer = await last(); await shot("3-dataset");
const dl = pg.waitForEvent("download"); await pg.click("text=Make a report"); out.report = (await dl).suggestedFilename();
await pg.setViewportSize({ width: 390, height: 844 }); out.phone = await pg.evaluate(() => document.documentElement.scrollWidth > innerWidth ? "scrolls sideways" : "fits"); await shot("4-phone");
if (!process.env.KEEP) { pg.on("dialog", (d) => d.accept()); await pg.click("button:has-text('Delete')"); await pg.waitForSelector("text=Campaign datasets"); }
console.log(JSON.stringify({ ...out, outside: [...outside], bad }, null, 1)); await b.close();
