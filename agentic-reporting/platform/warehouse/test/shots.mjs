// Pictures of the SQL page, as an analyst.   node test/shots.mjs
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";
const root = join(import.meta.dirname, "../../.."), { chromium } = createRequire(join(root, "lenspack/node_modules/.pnpm/playwright@1.63.0/node_modules/playwright/package.json"))("playwright");
const b = await chromium.launch({ executablePath: process.env.CHROME }), pg = await b.newPage({ viewport: { width: 1360, height: 900 } }), errors = [], shot = (n) => pg.screenshot({ path: join(import.meta.dirname, `../shots/${n}.png`) });
pg.on("console", (m) => m.type() === "error" && errors.push(m.text())); pg.on("pageerror", (e) => errors.push(String(e)));
await pg.goto(`${process.env.SQL_URL ?? "http://127.0.0.1:8525"}/`); await pg.waitForSelector(".dg-btn-primary"); await shot("sql-1-sign-in");
await pg.click(".dg-btn-primary"); await pg.fill("#username", "analyst"); await pg.fill("#password", execFileSync(join(root, "platform/identity/identity"), ["password", "HCMDEMO", "analyst"], { encoding: "utf8" }).trim()); await pg.click("#kc-login");
await pg.waitForSelector("#tables details", { timeout: 9000 }).catch(async (e) => { await shot("sql-x"); console.log(errors, pg.url().split('?')[0]); throw e; }); await pg.click("#run"); await pg.waitForSelector("#result td"); await shot("sql-2-answer");
await pg.fill("#sql", "DROP TABLE fact_task"); await pg.click("#run"); await pg.waitForSelector('#note [data-kind="error"]'); await shot("sql-3-refused");
await pg.setViewportSize({ width: 390, height: 844 }); await shot("sql-4-phone");
console.log(await pg.evaluate(() => document.documentElement.scrollWidth > innerWidth ? "page scrolls sideways on a phone" : "fits a phone"), "| errors:", errors.filter((e) => !/400/.test(e)));
await b.close();
