// One check in a real browser against the mock. Used by browser-check.mjs, which says how to run it.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { serve } from "./mock.mjs";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? "playwright");
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ["--no-sandbox"] });
let failed = 0;
/** Opens the mock in a fresh window, does the work, and counts a failure. Any script error or blocked content fails it too. */
export async function check(name, { scene = "day", person = "p_district", width = 1366, pace = 150, signIn }, work) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return;
  const s = await serve({ scene, port: 0, pace, soonMs: 55000, signIn }), base = `http://127.0.0.1:${s.port}`, c = await browser.newContext({ viewport: { width, height: 844 } }), p = await c.newPage(), errors = [];
  p.on("pageerror", (e) => errors.push(e.message)); p.on("console", (m) => { if (/Content Security|Refused/.test(m.text())) errors.push(m.text()); });
  try {
    if (signIn) await c.request.get(`${base}/dev/next?person=${person}`); else await c.request.post(`${base}/api/sign-in`, { data: { person }, headers: { origin: base } });
    const go = async (hash) => { await p.goto(`${base}/#/${hash}`); await p.waitForSelector("h1"); await p.waitForTimeout(500); }, dev = (what) => c.request.get(`${base}/dev/${what}`);
    await work({ p, go, dev, s, c, base }); assert.deepEqual(errors, []); console.log("ok   ", name);
  } catch (e) { failed++; console.log("FAIL ", name, "\n      ", e.message.split("\n").slice(0, 6).join("\n       ")); } finally { await c.close(); await s.close(); }
}
export async function finish() { await browser.close(); console.log(failed ? `${failed} failed` : "all well"); process.exit(failed ? 1 : 0); }
